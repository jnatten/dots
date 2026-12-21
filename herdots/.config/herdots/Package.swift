// swift-tools-version:6.2
import PackageDescription

// v14 rather than the host's: nothing here needs a recent API, and the
// committed bundle should still run on an older Mac
let package = Package(
    name: "herdots",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "herdots", swiftSettings: [.swiftLanguageMode(.v5)])
    ]
)
