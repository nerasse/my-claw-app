import GuidedSSH
import React
import UIKit

@objc(EasySsh) final class EasySshModule: NSObject, RCTInvalidating {
  private let installer = GuidedInstaller()
  @objc static func requiresMainQueueSetup() -> Bool { false }
  @objc func constantsToExport() -> [AnyHashable: Any] { ["available": GuidedInstaller.available] }
  @objc func invalidate() { installer.invalidate() }

  private func invoke(_ operation: GuidedInstaller.Operation, _ options: [String: Any],
    _ resolve: @escaping RCTPromiseResolveBlock, _ reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async { [installer] in
      let keepAwake = operation == .apply && !UIApplication.shared.isIdleTimerDisabled
      if keepAwake { UIApplication.shared.isIdleTimerDisabled = true }
      installer.execute(operation, options: options) { value, code in
        if keepAwake { UIApplication.shared.isIdleTimerDisabled = false }
        if let code { reject(code, "Guided installation failed", nil) }
        else { resolve(value) }
      }
    }
  }

  @objc func probe(_ options: [String: Any], resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock) { invoke(.probe, options, resolve, reject) }

  @objc func inspect(_ options: [String: Any], resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock) { invoke(.inspect, options, resolve, reject) }

  @objc func apply(_ options: [String: Any], resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock) { invoke(.apply, options, resolve, reject) }

  @objc func close(_ options: [String: Any], resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock) { invoke(.close, options, resolve, reject) }
}
