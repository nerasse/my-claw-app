// swift-tools-version:6.1
import PackageDescription

let package = Package(
  name: "GuidedSSH",
  platforms: [.iOS("16.4"), .macOS(.v13)],
  products: [.library(name: "GuidedSSH", targets: ["GuidedSSH"])],
  dependencies: [
    .package(url: "https://github.com/apple/swift-nio-ssh.git", exact: "0.15.5"),
    .package(url: "https://github.com/apple/swift-nio.git", from: "2.81.0"),
  ],
  targets: [
    .target(name: "GuidedSSH", dependencies: [
      .product(name: "NIOSSH", package: "swift-nio-ssh"),
      .product(name: "NIOCore", package: "swift-nio"),
      .product(name: "NIOPosix", package: "swift-nio"),
    ], resources: [.copy("Resources/easy")]),
    .testTarget(name: "GuidedSSHTests", dependencies: ["GuidedSSH"]),
  ],
  swiftLanguageModes: [.v5]
)
