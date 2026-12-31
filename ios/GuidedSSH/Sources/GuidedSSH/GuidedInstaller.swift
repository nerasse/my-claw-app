import CryptoKit
import Foundation

// Expose the same four operations as Android. Neither arbitrary commands nor
// installer bytes can be supplied by JavaScript.
public final class GuidedInstaller {
  public enum Operation { case probe, inspect, apply, close }

  private struct Pending {
    let session = UUID().uuidString
    let expires = ContinuousClock().now.advanced(by: .seconds(300))
    let connection: SSHConnection
    let domain: String
    let review: Review
  }

  private let queue = DispatchQueue(label: "app.myclaw.guided-installer")
  private var pending: Pending?
  private let lifecycle = NSLock()
  private weak var active: SSHConnection?
  private var invalidated = false

  public init() {}

  // A React reload can happen while the serial queue is waiting for SSH output.
  private func track(_ connection: SSHConnection) throws -> SSHConnection {
    lifecycle.lock()
    defer { lifecycle.unlock() }
    guard !invalidated else {
      connection.close()
      throw SetupFailure("SESSION")
    }
    active = connection
    return connection
  }

  private static func resource(_ name: String) -> URL? {
    Bundle.module.url(forResource: name, withExtension: nil, subdirectory: "easy")
  }

  public static var available: Bool {
    ["check.sh", "receive.sh", "myclaw-easy.bin"].allSatisfy { resource($0) != nil }
  }

  private func asset(_ name: String) throws -> Data {
    guard let url = Self.resource(name) else { throw SetupFailure("EXIT_32") }
    return try Data(contentsOf: url)
  }

  public func execute(_ operation: Operation, options: [String: Any],
    completion: @escaping @MainActor ([String: Any]?, String?) -> Void
  ) {
    queue.async { [self] in
      do {
        guard Self.available else { throw SetupFailure("SESSION") }
        let result: [String: Any]?
        switch operation {
        case .probe:
          close()
          let connection = try track(SSHConnection(endpoint: Endpoint(options)))
          defer { connection.close() }
          result = try connection.probe()
        case .inspect:
          close()
          result = try inspect(options)
        case .apply:
          result = try apply(options)
        case .close:
          if let item = pending, item.session == (options["session"] as? String) { close() }
          result = nil
        }
        DispatchQueue.main.async { completion(result, nil) }
      } catch {
        let code = (error as? SetupFailure)?.code ?? "SSH"
        DispatchQueue.main.async { completion(nil, "E_EASY_" + code) }
      }
    }
  }

  private func inspect(_ options: [String: Any]) throws -> [String: Any] {
    guard let expected = options["fingerprint"] as? String, expected.matches("SHA256:[a-zA-Z0-9+/]{43}"),
      let password = options["password"] as? String, (1...4096).contains(password.utf8.count)
    else { throw SetupFailure("SSH") }
    let endpoint = try Endpoint(options)
    let domain = try Endpoint.host(options["domain"])
    try endpoint.confirm(domain)
    let ssh = try track(SSHConnection(endpoint: endpoint, expected: expected, password: password))
    do {
      let response = try ssh.run("-s -- " + domain, input: asset("check.sh"), seconds: 60)
      let review = try Review(response)
      let item = Pending(connection: ssh, domain: domain, review: review)
      pending = item
      queue.asyncAfter(deadline: .now() + 300) { [weak self, session = item.session] in
        if self?.pending?.session == session { self?.close() }
      }
      return [
        "session": item.session, "distro": review.distro, "mode": review.mode,
        "driver": review.driver, "memory": review.memory, "disk": review.disk,
      ]
    } catch {
      ssh.close()
      throw error
    }
  }

  private func apply(_ options: [String: Any]) throws -> [String: Any] {
    guard let item = pending, item.session == (options["session"] as? String) else { throw SetupFailure("SESSION") }
    pending = nil
    let ssh = item.connection
    defer { ssh.close() }
    guard ContinuousClock().now < item.expires, ssh.isActive else { throw SetupFailure("SESSION") }
    try ssh.endpoint.confirm(item.domain)
    let archive = try asset("myclaw-easy.bin")
    guard (1...10_000_000).contains(archive.count),
      let script = String(data: try asset("receive.sh"), encoding: .utf8)
    else { throw SetupFailure("EXIT_32") }
    let digest = SHA256.hash(data: archive).map { String(format: "%02x", $0) }.joined()
    let escaped = script.replacingOccurrences(of: "'", with: "'\\''")
    let arguments = "-c '\(escaped)' easy \(item.domain) \(item.review.argument) \(digest)"
    let url = try ssh.run(arguments, input: archive, seconds: 2700)
    try ssh.endpoint.confirm(item.domain)
    return ["url": try Review.claim(url, domain: item.domain)]
  }

  private func close() {
    pending?.connection.close()
    pending = nil
  }

  public func invalidate() {
    lifecycle.lock()
    invalidated = true
    active?.close()
    lifecycle.unlock()
    queue.async { [self] in close() }
  }
}
