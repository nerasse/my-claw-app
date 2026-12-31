import XCTest
@testable import GuidedSSH

final class ProtocolTests: XCTestCase {
  func testShellArgumentsMustBeCanonicalHosts() throws {
    XCTAssertEqual(try Endpoint.host("my-host.example.net"), "my-host.example.net")
    XCTAssertEqual(try Endpoint.host("1.2.3.4"), "1.2.3.4")
    for address in ["x", "x.example\n", "a..com", "a.com:22", "a.com;id", "$(id).com",
                    "-o.com", "256.0.0.1", "1.2.3.04", "a.-x.com"] {
      XCTAssertThrowsError(try Endpoint.host(address), address)
    }
  }

  func testPrivateAndAmbiguousAddressesAreRejected() {
    XCTAssertTrue(Endpoint.publicAddress("1.2.3.4"))
    for address in ["127.0.0.1", "10.0.0.1", "100.64.0.1", "169.254.1.1", "172.20.1.1",
                    "192.168.1.2", "224.1.1.1", "203.0.113.1", "::1"] {
      XCTAssertFalse(Endpoint.publicAddress(address), address)
    }
  }

  func testReviewAllowsOnlyTheKnownFlags() throws {
    let review = try Review("EASY1 OK debian resume existing 4096 30000")
    XCTAssertEqual(review.argument, "debian-resume-existing")
    XCTAssertEqual(review.memory, 4096)
    XCTAssertEqual(review.disk, 30000)
    XCTAssertThrowsError(try Review("EASY1 RUNNING")) { error in
      XCTAssertEqual((error as? SetupFailure)?.code, "RUNNING")
    }
    for line in ["", "EASY1 unknown", "EASY1 OK debian fresh install 1 -2",
                 "EASY1 OK ubuntu fresh install;id 1 2", "EASY1 OK ubuntu fresh install 1 2\nmore"] {
      XCTAssertThrowsError(try Review(line)) { error in
        XCTAssertEqual((error as? SetupFailure)?.code, "CHECK")
      }
    }
  }

  func testPairingRequiresTheExactOriginAndSingleCode() throws {
    let domain = "chat.example.net"
    let url = "https://chat.example.net/pair#01234ABC"
    XCTAssertEqual(try Review.claim(url, domain: domain), url)
    XCTAssertThrowsError(try Review.claim(url, domain: "example.net"))
    for invalid in [url + "0", url + "\n", url + "?x=y", "http://chat.example.net/pair#01234ABC",
                    "https://chat.example.net@other.example.net/pair#01234ABC", "https://chat.example.net/pair#IIIIIIII"] {
      XCTAssertThrowsError(try Review.claim(invalid, domain: domain))
    }
  }
}
