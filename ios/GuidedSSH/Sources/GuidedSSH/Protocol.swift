import Darwin
import Foundation

struct SetupFailure: Error {
  let code: String
  init(_ code: String) { self.code = code }
}

extension String {
  func matches(_ pattern: String) -> Bool {
    range(of: pattern, options: .regularExpression) == (startIndex..<endIndex)
  }
}

// The bridge is untrusted. Only validated DNS labels or canonical IPv4 addresses can
// become shell arguments. Reject split DNS before authenticating and before pairing.
struct Endpoint {
  let user: String
  let address: String
  let port: Int

  init(_ options: [String: Any]) throws {
    guard let user = options["user"] as? String, user.matches("[a-z_][a-z0-9_-]{0,31}"),
      let port = options["port"] as? Int, (1...65535).contains(port)
    else { throw SetupFailure("SSH") }
    self.user = user
    self.port = port
    address = try Self.ipv4(Self.host(options["host"]))
  }

  static func host(_ value: Any?) throws -> String {
    guard let name = value as? String, (3...253).contains(name.utf8.count)
    else { throw SetupFailure("ADDRESS") }
    let labels = name.components(separatedBy: ".")
    guard labels.count > 1, labels.allSatisfy({ $0.matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?") }),
      labels.last?.matches("[a-z]{2,63}") == true ||
        (labels.count == 4 && labels.allSatisfy({ label in UInt8(label).map { String($0) } == label }))
    else { throw SetupFailure("ADDRESS") }
    return name
  }

  static func ipv4(_ host: String) throws -> String {
    var hints = addrinfo()
    hints.ai_family = AF_UNSPEC
    hints.ai_socktype = SOCK_STREAM
    var result: UnsafeMutablePointer<addrinfo>?
    guard getaddrinfo(host, nil, &hints, &result) == 0, let first = result
    else { throw SetupFailure("ADDRESS") }
    defer { freeaddrinfo(first) }
    var addresses: Set<String> = []
    var current = result
    while let record = current?.pointee {
      var text = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
      guard record.ai_family == AF_INET,
        getnameinfo(record.ai_addr, record.ai_addrlen, &text, socklen_t(INET_ADDRSTRLEN), nil, 0, NI_NUMERICHOST) == 0
      else { throw SetupFailure("ADDRESS") }
      addresses.insert(String(cString: text))
      current = record.ai_next
    }
    guard addresses.count == 1, let ip = addresses.first, publicAddress(ip)
    else { throw SetupFailure("ADDRESS") }
    return ip
  }

  static func publicAddress(_ ip: String) -> Bool {
    let parts = ip.split(separator: ".").compactMap { UInt8($0) }
    guard parts.count == 4 else { return false }
    switch (parts[0], parts[1], parts[2]) {
    case (0, _, _), (10, _, _), (100, 64...127, _), (127, _, _), (169, 254, _),
         (172, 16...31, _), (192, 0, 0), (192, 0, 2), (192, 168, _), (198, 18...19, _),
         (198, 51, 100), (203, 0, 113), (224..., _, _):
      return false
    default: return true
    }
  }

  func confirm(_ domain: String) throws {
    guard try Self.ipv4(domain) == address else { throw SetupFailure("ADDRESS") }
  }
}

struct Review {
  let distro, mode, driver: String
  let memory, disk: Int
  var argument: String { [distro, mode, driver].joined(separator: "-") }

  init(_ response: String) throws {
    let values = response.components(separatedBy: " ")
    if response.matches("EASY1 (BUSY|RUNNING|CAPACITY|DOCKER|ADDRESS|PRIVILEGE|PLATFORM)") {
      throw SetupFailure(values[1])
    }
    guard values.count == 7, values[0] == "EASY1", values[1] == "OK",
      ["ubuntu", "debian"].contains(values[2]), ["fresh", "resume"].contains(values[3]),
      ["install", "existing"].contains(values[4]), values[5].matches("[0-9]{1,12}"),
      values[6].matches("[0-9]{1,12}"), let memory = Int(values[5]), let disk = Int(values[6])
    else { throw SetupFailure("CHECK") }
    distro = values[2]
    mode = values[3]
    driver = values[4]
    self.memory = memory
    self.disk = disk
  }

  static func claim(_ url: String, domain: String) throws -> String {
    let prefix = "https://" + domain + "/pair#"
    guard url.hasPrefix(prefix), String(url.dropFirst(prefix.count)).matches("[0-9A-HJKMNP-TV-Z]{8}")
    else { throw SetupFailure("CLAIM") }
    return url
  }
}
