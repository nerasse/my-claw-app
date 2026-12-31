import CryptoKit
import Darwin
import Foundation
@preconcurrency import NIOCore
@preconcurrency import NIOPosix
@preconcurrency import NIOSSH

// The first handshake stops before user authentication. The second handshake and every
// rekey must present the exact key that the owner verified outside this connection.
private final class HostPin: NIOSSHClientServerAuthenticationDelegate {
  let expected: String?
  var observed: [String: String]?
  var rejected = false
  init(expected: String?) { self.expected = expected }

  func validateHostKey(hostKey: NIOSSHPublicKey, validationCompletePromise: EventLoopPromise<Void>) {
    let parts = String(openSSHPublicKey: hostKey).split(separator: " ")
    if parts.count == 2, let key = Data(base64Encoded: String(parts[1])) {
      let digest = Data(SHA256.hash(data: key)).base64EncodedString()
      let fingerprint = "SHA256:" + digest.replacingOccurrences(of: "=", with: "")
      observed = ["algorithm": String(parts[0]), "fingerprint": fingerprint]
      if expected == fingerprint {
        validationCompletePromise.succeed(())
        return
      }
    }
    rejected = true
    validationCompletePromise.fail(SetupFailure("KEY"))
  }
}

private final class CloseOnError: ChannelInboundHandler {
  typealias InboundIn = Any
  func errorCaught(context: ChannelHandlerContext, error: Error) { context.close(promise: nil) }
}

// One SSH exec channel per fixed operation. Never allocate an unbounded terminal
// buffer or pass server stderr, prompts or raw errors through the React bridge.
private final class ScriptChannel: ChannelDuplexHandler {
  typealias InboundIn = SSHChannelData
  typealias OutboundIn = SSHChannelData
  typealias OutboundOut = SSHChannelData
  private let command: String
  private let input: Data
  private var bytes = Data()
  private var status: Int?
  private var failed = false

  init(_ command: String, _ input: Data) {
    self.command = command
    self.input = input
  }

  func handlerAdded(context: ChannelHandlerContext) {
    let channel = context.channel
    channel.setOption(ChannelOptions.allowRemoteHalfClosure, value: true).whenFailure { _ in
      channel.close(promise: nil)
    }
  }

  func channelActive(context: ChannelHandlerContext) {
    let request = SSHChannelRequestEvent.ExecRequest(command: command, wantReply: false)
    context.triggerUserOutboundEvent(request, promise: nil)
    var buffer = context.channel.allocator.buffer(capacity: input.count)
    buffer.writeBytes(input)
    let data = SSHChannelData(type: .channel, data: .byteBuffer(buffer))
    context.writeAndFlush(wrapOutboundOut(data), promise: nil)
    // NIOSSH queues EOF after the last byte, including when the remote window is full.
    context.close(mode: .output, promise: nil)
  }

  func channelRead(context: ChannelHandlerContext, data: NIOAny) {
    let message = unwrapInboundIn(data)
    guard message.type == .channel else { return }
    guard case .byteBuffer(let buffer) = message.data, bytes.count + buffer.readableBytes <= 2048 else {
      failed = true
      context.close(promise: nil)
      return
    }
    bytes.append(contentsOf: buffer.readableBytesView)
  }

  func userInboundEventTriggered(context: ChannelHandlerContext, event: Any) {
    if let event = event as? SSHChannelRequestEvent.ExitStatus { status = event.exitStatus }
    else { context.fireUserInboundEventTriggered(event) }
  }

  func errorCaught(context: ChannelHandlerContext, error: Error) {
    failed = true
    context.close(promise: nil)
  }

  func result() throws -> String {
    guard !failed, let status, let line = String(data: bytes, encoding: .utf8) else { throw SetupFailure("SSH") }
    guard status == 0 else { throw SetupFailure((31...37).contains(status) ? "EXIT_\(status)" : "SSH") }
    return line.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

// All blocking waits are isolated on GuidedInstaller's dedicated serial queue.
// Handler state is read back on the same event loop that writes it.
final class SSHConnection {
  let endpoint: Endpoint
  private let channel: Channel
  private let pin: HostPin
  var isActive: Bool { channel.isActive }

  init(endpoint: Endpoint, expected: String? = nil, password: String = "") throws {
    let pin = HostPin(expected: expected)
    self.endpoint = endpoint
    self.pin = pin
    let address = try SocketAddress(ipAddress: endpoint.address, port: endpoint.port)
    channel = try ClientBootstrap(group: MultiThreadedEventLoopGroup.singleton)
      .connectTimeout(.seconds(20))
      .channelOption(ChannelOptions.socket(SocketOptionLevel(SOL_SOCKET), SO_KEEPALIVE), value: 1)
      .channelInitializer { channel in
        channel.eventLoop.makeCompletedFuture {
          let handler = NIOSSHHandler(
            role: .client(.init(
              userAuthDelegate: SimplePasswordDelegate(username: endpoint.user, password: password),
              serverAuthDelegate: pin
            )), allocator: channel.allocator, inboundChildChannelInitializer: nil)
          let pipeline = channel.pipeline.syncOperations
          try pipeline.addHandler(handler)
          try pipeline.addHandler(CloseOnError())
        }
      }.connect(to: address).wait()
  }

  func close() { channel.close(promise: nil) }

  func probe() throws -> [String: String] {
    let deadline = channel.eventLoop.scheduleTask(in: .seconds(15)) { [channel] in channel.close(promise: nil) }
    defer { deadline.cancel() }
    try channel.closeFuture.wait()
    guard let observed = try channel.eventLoop.submit({ [pin] in pin.observed }).wait()
    else { throw SetupFailure("PROBE") }
    return observed
  }

  func run(_ arguments: String, input: Data, seconds: Int64) throws -> String {
    let prefix = endpoint.user == "root" ? "" : "sudo -n -- "
    let environment = "/usr/bin/env -i HOME=/root PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C /bin/bash "
    let operation = ScriptChannel(prefix + environment + arguments, input)
    let limit = NIODeadline.now() + .seconds(seconds)
    let deadline = channel.eventLoop.scheduleTask(deadline: limit) { [channel] in channel.close(promise: nil) }
    defer { deadline.cancel() }
    do {
      let child = try channel.pipeline.handler(type: NIOSSHHandler.self).flatMap { [channel] handler in
        let opened = channel.eventLoop.makePromise(of: Channel.self)
        handler.createChannel(opened) { child, type in
          guard type == .session else { return child.eventLoop.makeFailedFuture(SetupFailure("SSH")) }
          return child.eventLoop.makeCompletedFuture {
            try child.pipeline.syncOperations.addHandler(operation)
          }
        }
        return opened.futureResult
      }.wait()
      try child.closeFuture.wait()
      return try child.eventLoop.submit { try operation.result() }.wait()
    } catch {
      if try channel.eventLoop.submit({ [pin] in pin.rejected }).wait() { throw SetupFailure("KEY") }
      if NIODeadline.now() >= limit { throw SetupFailure("TIMEOUT") }
      throw error
    }
  }
}
