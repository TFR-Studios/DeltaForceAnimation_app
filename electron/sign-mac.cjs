/* ============================================================================
 * macOS ad-hoc 签名钩子(electron-builder 的 mac.sign)
 *
 * 背景:
 *   本机没有 Apple Developer ID 证书,正式签名无从谈起;但 Electron 应用仍然
 *   必须签名,否则 Hardened Runtime 下 V8 JIT 会失效、koffi 加载系统原生库会
 *   被拦,而且 Gatekeeper 会把未签名的 app 报成"已损坏,无法打开"。ad-hoc
 *   签名(codesign --sign -)不需要证书,能让 codesign --verify 通过,并把
 *   entitlements 与 Hardened Runtime 真正落到 bundle 上,是本机分发唯一可行
 *   的签名方式。
 *
 * 为什么需要这个钩子:
 *   electron-builder 24 不会把 mac.identity = "-" 识别成 ad-hoc —— 它会把
 *   "-" 当成证书名去钥匙串里找,找不到就 "skipped macOS application code
 *   signing",最后产物只剩 Electron 二进制自带的 linker-signed 签名,bundle
 *   本身并没有被签名(codesign --verify --deep --strict 失败)。
 *   提供 sign 钩子后,macPackager 即使找不到证书也会继续走签名流程并调用它。
 *
 * 为什么不用 electron-builder 自带的 @electron/osx-sign:
 *   osx-sign 会把 bundle 拆成单个文件逐个签名,在本机(APFS 外置卷 + Electron
 *   Framework 的多层符号链接)上签名后 verify 会报
 *   "the code cannot be read by the verifier (file system permissions etc.)"。
 *   直接用 codesign --deep 对整个 bundle 签名,实测同一份产物在本地盘与外置
 *   盘都能通过 --verify --deep --strict,更稳。
 *
 * 做法:
 *   对整个 app bundle 跑一次 codesign --deep,带上 Hardened Runtime 与
 *   entitlements;签完立刻验证,签名失败就抛错让打包失败,避免产出坏包。
 * ==========================================================================*/
'use strict'

const { execFileSync } = require('child_process')
const path = require('path')

const APP_DIR = path.resolve(__dirname, '..')
const ENTITLEMENTS = path.join(APP_DIR, 'build', 'entitlements.mac.plist')

/**
 * electron-builder mac.sign 钩子。
 * @param {object} params electron-builder 传入的签名参数(app / platform / identity /
 *   optionsForFile / binaries / keychain 等)
 * @returns {Promise<void>}
 */
module.exports = async function sign(params) {
  const app = params.app

  // 对整个 bundle 做 ad-hoc 签名(含 Hardened Runtime 与 entitlements)。
  execFileSync('codesign', [
    '--force',
    '--sign', '-',
    '--deep',
    '--options', 'runtime',
    '--entitlements', ENTITLEMENTS,
    app,
  ], { stdio: 'inherit' })

  // 签名后立即验证,失败则中断打包,绝不产出签名损坏的 DMG。
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app], { stdio: 'inherit' })
}
