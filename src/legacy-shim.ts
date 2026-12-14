/* ============================================================================
 * 老内核补丁(src/legacy-shim.ts)
 *
 * 存在的唯一理由:安卓端跑的是**系统 WebView**,版本跟着 ROM 走,长期停在 Chromium
 * 74~86(实测 vivo S5 / Y9s / Y31s)。Vite 的默认构建目标是 Chrome 107,语法可以靠
 * esbuild 降级,**运行期 API 不会自动补** —— 缺一个就在模块顶层抛 TypeError,
 * 表现和"语法不支持"一模一样:界面停在加载层、什么都点不动。
 *
 * 这里只补"确实用到了、又在目标内核里没有"的那几个,不引入任何 polyfill 库:
 *   · Element/Document.prototype.replaceChildren —— Chromium 86(主界面与手机外壳都在用);
 *   · Promise.allSettled —— Chromium 76(导出并发收尾在用)。
 *
 * 约束:本模块必须排在 main.ts 所有 import 之前(见 main.ts 顶部),否则它补丁的对象
 * 可能已经被更早求值的模块用过了。
 * ========================================================================== */

/** 把 replaceChildren(...nodes) 的实参统一成节点:字符串转文本节点,null/undefined 忽略。 */
function toNodes(args: ArrayLike<unknown>): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const v = args[i];
    if (v === null || v === undefined) continue;
    out.push(v instanceof Node ? v : document.createTextNode(String(v)));
  }
  return out;
}

/** 补一个"ParentNode 上缺 replaceChildren 就装一个"的小工具(Element 与 Document 都要)。 */
function installReplaceChildren(proto: any): void {
  if (!proto || typeof proto.replaceChildren === 'function') return;
  Object.defineProperty(proto, 'replaceChildren', {
    configurable: true,
    writable: true,
    value: function replaceChildren(this: Node, ...args: unknown[]): void {
      const nodes = toNodes(args);
      while (this.firstChild) this.removeChild(this.firstChild);
      for (const n of nodes) this.appendChild(n);
    },
  });
}
installReplaceChildren(typeof Element !== 'undefined' ? Element.prototype : null);
installReplaceChildren(typeof Document !== 'undefined' ? Document.prototype : null);

/** Chromium 76 之前的 Promise 没有 allSettled(导出并发收尾依赖它)。 */
if (typeof Promise !== 'undefined' && typeof (Promise as any).allSettled !== 'function') {
  (Promise as any).allSettled = function allSettled<T>(iterable: Iterable<T | PromiseLike<T>>) {
    const list: Array<T | PromiseLike<T>> = Array.from(iterable as any);
    return Promise.all(list.map((p) => Promise.resolve(p).then(
      (value) => ({ status: 'fulfilled', value }),
      (reason) => ({ status: 'rejected', reason }),
    )));
  };
}

/* ============================================================================
 * ElementInternals.shadowRoot(Chromium 88 之前没有) —— 这是"启动失败"的一个
 * 真实来源,不是理论缺口:
 *   @fluentui/web-components 3.x 把控件状态写成 CSS 自定义状态(:state()),
 *   用 CSS.supports('selector(:state(g))') 判支持(Chromium 90+);
 *   不支持时退回宿主元素上的 state--xxx 属性,写法是
 *     elementInternals.shadowRoot.host.toggleAttribute('state--xxx')
 *   而 ElementInternals.shadowRoot 在 <88 的内核上根本不存在 —— 于是
 *   「Cannot read property 'host' of undefined」,抛点在 <fluent-switch> 被构造、
 *   第一次写 checked 的那一刻(88/89 上宿主还没 attachShadow,拿到的是 null,
 *   报 'host' of null)。整条启动链(upgradeSwitches → boot)因此中断。
 *
 * 这里补一个只读 getter 兜住"元素确实被造出来了"的情况:把 attachInternals() 的实例
 * 与宿主关联,返回宿主自己的 shadowRoot;宿主尚未 attachShadow(构造期的常态)时返回
 * 一个只有 host 的替身 —— 组件库对它只用 .host。
 * 真正的止损在 src/ui-upgrade.ts 的能力门槛(不支持就不造 Fluent 元素)与
 * main.ts 的升级隔离,三者叠加才稳。
 * ========================================================================== */
(function installInternalsShadowRoot(): void {
  const internalsCtor = (globalThis as any).ElementInternals;
  const hostProto = typeof HTMLElement !== 'undefined' ? (HTMLElement.prototype as any) : null;
  if (!internalsCtor || !internalsCtor.prototype || !hostProto) return;
  if (typeof hostProto.attachInternals !== 'function') return;
  if ('shadowRoot' in internalsCtor.prototype) return; // 新内核原生就有,一个字节都不动
  try {
    const owners = new WeakMap<object, Element>();
    const original = hostProto.attachInternals as () => unknown;
    hostProto.attachInternals = function patchedAttachInternals(this: Element): unknown {
      const internals = original.call(this);
      if (internals && typeof internals === 'object') owners.set(internals as object, this);
      return internals;
    };
    Object.defineProperty(internalsCtor.prototype, 'shadowRoot', {
      configurable: true,
      get(this: object) {
        const el = owners.get(this);
        if (!el) return null;
        return (el as any).shadowRoot ?? { host: el };
      },
    });
  } catch {
    /* 原型不可写就算了:ui-upgrade 的门槛不会造出需要它的元素 */
  }
})();

export {};
