'use strict';
/* ============================================================================
 * 内置帮助知识库（electron/help-kb.cjs）
 * ---------------------------------------------------------------------------
 * 为应用内 AI 素材助手与 MCP 的 search_app_help 工具提供离线帮助检索。
 * 纯数据 + 纯函数：不依赖第三方包、不读取任何运行时文件，全部内容内嵌。
 *
 * 导出：
 *   HELP_ENTRIES  帮助条目数组，每项 { id, title, keywords, content }
 *   HELP_SUMMARY  给系统提示用的精炼功能地图
 *   searchHelp(query, limit = 4) -> { total, items: [{ id, title, content }] }
 *
 * 检索规则：
 *   - 标题命中 > 关键词命中 > 正文命中（同一检索词分别以 100 / 30 / 8 倍加权）；
 *   - 英文大小写不敏感（统一转小写并做 NFKC 归一）；
 *   - 查询拆成英文/数字词与连续汉字片段；连续汉字额外拆二元片段，单字查询也兼容；
 *   - 按总分降序取前 limit 条，total 为命中条目总数（不受 limit 影响）；
 *   - 返回的 content 裁剪到约 600 字（按码点计，超出时尾部加省略号）；
 *   - 空查询或只有标点的查询返回 { total: 0, items: [] }。
 * ========================================================================== */

const MAX_CONTENT_CHARS = 600;
const DEFAULT_LIMIT = 4;
const FIELD_WEIGHT = { title: 100, keywords: 30, content: 8 };
const PHRASE_BONUS = { title: 160, keywords: 60, content: 12 };

const HELP_ENTRIES = [
  {
    id: 'navigation',
    title: '页面导航：主页、动画编辑器、图片编辑器、提取、日志与设置',
    keywords: ['导航', '页面', '入口', '菜单位置', '侧边栏', '侧栏', '主页', '动画编辑器', '图片编辑器', '音频提取', '图片提取', '日志', '下载列表', '设置', '关于', '关于与更新', '手机端', '底栏', '怎么切换', '在哪'],
    content: [
      '应用打开默认在「主页」。Windows 桌面版左侧导航轨按「创作 → 工具 → 系统」分组排列：主页、动画编辑器、图片编辑器（创作）；音频提取、图片提取（工具）；日志、下载列表、设置（系统）。「下载列表」是动作入口，点它会打开下载面板；音频提取与图片提取只在带有本机专属模块的桌面构建中出现，缺失时对应入口自动隐藏。',
      '设置页包含导出默认值、主题、侧栏、更新、诊断以及「关于与更新」卡片：版本、检查更新、设备信息与许可都在这张卡片里，没有单独的「关于」页，旧版关于链接会定位到该卡片。',
      '手机 / Android 底栏只有五格：主页、动画编辑器、图片编辑器、日志、设置；音频提取、图片提取、下载列表仅桌面端提供。切换页面不会销毁另一边的编辑器状态；动画的编辑结果不落盘，仅「最近使用的动画」等少量偏好记在 localStorage。',
    ].join('\n'),
  },
  {
    id: 'animation-editor',
    title: '动画编辑器能改什么：文字、颜色、图标、时长、透明度、预设与音效',
    keywords: ['动画编辑器', '编辑动画', '文字', '文案', '改字', '颜色', '图标', '上传图标', '时长', '二次扫描', '透明度', '不透明度', '预设', '音效', '音量', '调色', '形状图层', '主题颜色', '上传音效', '重置', '位置暴露', '大战场', '任务弹窗', '首领入侵'],
    content: [
      '在「动画编辑器」里，用顶栏「当前动画」触发器或按 /、Ctrl+K 打开画廊选择动画，右侧编辑面板会按该动画支持的能力显示可改项。',
      '文字图层：内容、颜色、透明度与逐层重置；改字后即使超出原字库也不会消失。形状 / 图片 / 预合成图层：填充或描边颜色、图片调色、透明度与重置；有「主题颜色」的动画可整族替换配色，部分动画另有「动画主题色」。',
      '图标：在「图标选择」中换内置图或上传自定义图片（≤2MB，仅当前会话有效）；部分动画有图标显示开关、图标透明度或居中微调，位置暴露动画分「位置暴露 / 二次扫描」两段设置。',
      '时长：只有位置暴露动画提供主段时长、二次扫描开关与时长（其余动画的关键帧或逐帧序列固定，不显示时长区块）。预设：大战场弹窗可一键套用「图标 + 主标题 + 内容」。',
      '音效：每套动画都有音效卡片，可上传 MP3 / WAV / M4A / OGG / FLAC（桌面上限 24MB；出厂无声的动画也能补音频层）、调 0–200% 音量、试听与恢复内置。上传的音频只在本次会话有效，音量会记住；所有编辑刷新即还原。',
    ].join('\n'),
  },
  {
    id: 'export-formats',
    title: '导出 MP4 与透明 AVI：透明视频为什么发黑？系统播放器与剪映不认 alpha',
    keywords: ['导出', 'MP4', 'AVI', '透明 AVI', '透明视频', '透明背景', '透明视频发黑', '发黑', '黑底', 'alpha', '透明通道', '剪映', '系统播放器', 'AE', 'PR', '达芬奇', 'PotPlayer', 'VLC', '格式区别', '无压缩', 'BGRA', '音轨', '帧率', '下载', '透明视频不透明'],
    content: [
      '不勾选「透明背景」时可选 MP4 或 AVI，成片带当前背景色与音效，默认 60fps，分辨率跟随动画及所选档位。MP4 体积小、通用性好，适合剪映、手机与系统播放器；非透明 AVI 主要是 H.264-in-AVI，编不了时退 MJPEG。',
      '勾选「透明背景」后导出格式会锁定为 AVI，生成「透明 AVI」：无压缩 32 位 BGRA，alpha 直通不预乘，保留真实透明通道，体积很大（按无压缩帧计算，1080p 长动画可达数 GB）。',
      '透明视频在系统播放器或剪映里发黑、看起来不透明，不是导出失败：这些播放器只按黑底渲染，不识别 AVI 的 alpha 通道。请把透明 AVI 导入 AE / PR / 达芬奇等支持 alpha 的合成软件使用，或叠加到背景后由合成软件另出普通 MP4。',
      '文件名分别为 animation.mp4、animation.avi、animation_transparent.avi；兼容录制可能产出 animation.webm。导出完成后可在下载列表或结果提示的「打开文件夹」定位。',
    ].join('\n'),
  },
  {
    id: 'export-fallback',
    title: '编码降级与 .webm 例外、并行导出和线程数：导出格式为什么变了',
    keywords: ['编码降级', '降级', 'webm', '.webm', '导出格式变了', '导出成webm', 'VP9', 'MediaRecorder', '兼容录制', 'MJPEG', '没有H.264', 'H.264', '为什么是webm', '导出慢', '时长变长', '并行导出', '线程数', '并行线程数', '核数', '内存', '单路', '设置', '导出默认值', '4K'],
    content: [
      '导出的编码降级顺序：MP4 首选 H.264；本机没有可用 H.264 时改用 VP9 软件逐帧离线编码，仍封装为 MP4（浮层显示「MP4 · VP9」，时长精确）；仍不可用或编码失败时退回 MediaRecorder「兼容录制」。兼容录制按真实时间录，渲染慢会降帧、时长可能被拉长；它按设备支持挑容器，可能产出 animation.webm（WebM + Opus），所以下载名变成 .webm 属预期，不是文件名 bug。AAC 与 Opus 音轨编码都不可用时也会改走兼容录制。',
      '非透明 AVI 优先 H.264-in-AVI，失败或无方案时退 MJPEG（不经过 WebCodecs，时长不受渲染速度影响）。透明 AVI 不经过视频编码器，直接写无压缩 BGRA。',
      '并行导出在「设置 → 导出」里开关并选「并行线程数」：自动档按 CPU 核数与内存取 1–4 路（手机恒为 1；4 核及以下为 1，5–8 核 2 路，9–15 核 3 路，16 核以上 4 路，内存不足再降档）；手动固定值实际也封顶 4 路，4K 级大画面压到最多 2 路。只改快慢、不改画面。SVG 逐帧光栅化或需要缩放时强制单路。「恢复默认值」还原默认格式、分辨率、并行与线程数。',
    ].join('\n'),
  },
  {
    id: 'image-settlement',
    title: '图片编辑器·结算图：编辑内置 PSD、背景/文字/名片与等比、自由、透视三种缩放',
    keywords: ['图片编辑器', '结算图', 'PSD', '内置结算图', '导出PNG', '导出PSD', '背景', '自定义背景', '上传背景', '文字图层', '透明度', '颜色', '字号', '撤销', '恢复原样', '重载PSD', '名片', '等比', '自由', '透视', '四角', '旋转', '平移', '缩放', '打开文件夹', '上传名片', '像素', '自定义名片', '撤销修改'],
    content: [
      '图片编辑器顶部的「结算图 / 干员名片」页签可切换对象。结算图只编辑应用内置的结算图 PSD（进入页面自动载入），不能打开其它 PSD，也不提供导出 PSD；只导出 PNG。',
      '可改内容：①背景——4 张内置背景（默认、首领、场景 21、场景 40，离线可用）加自定义上传，换背景会补黑手机屏幕挖孔并对齐屏幕内容；②文字图层——内容、颜色、透明度，可单层「恢复原样」或整体「撤销修改」；③名片——从 190 张名片/皮肤素材中选图，或上传自定义名片，默认叠在屏幕挖孔内、不盖住手机边框。画布支持滚轮缩放、拖动平移、双击复位，点画面上的文字可直接选中图层。',
      '名片有三种缩放模式（默认透视）：「等比」锁原图宽高比，「自由」宽高独立，「透视」按四个角各自拖动做单应变形；框内拖动平移，顶部圆点绕中心旋转（按住 Shift 以 15° 吸附）。「复位」回默认透视四角，「恢复默认」清除名片。自定义背景与名片只在当前会话有效。',
      '导出按 PSD 原尺寸合成 PNG，整幅不透明；桌面端进入下载文件夹并登记下载列表，结果卡「打开文件夹」可定位，手机端落系统相册 Pictures/三角洲行动动画编辑器。图层效果、智能对象、剪贴蒙版按普通图层处理。',
    ].join('\n'),
  },
  {
    id: 'image-opcard',
    title: '图片编辑器·干员名片：背景、三个徽章、称号与文案，称号不能上传也没有透明度',
    keywords: ['干员名片', '名片编辑器', 'card.psd', '背景', '徽章', '三个徽章', '称号', '称号底图', '称号图标', '文案状态', '正常状态', '副标题状态', '文字', '透明度', '上传背景', '上传徽章', '上传图片', '不能上传', '无透明度', '恢复默认', '导出PNG', '在线加载', 'GitCode', '缩略图', '兜底', '断网', '缓存', '本地缩略图'],
    content: [
      '入口：图片编辑器 → 顶部页签「干员名片」，首次切过去才载入内置 card.psd（896×1440）。',
      '可改项：背景——从名片库/皮肤库选图，或上传自己的图，并用大小、水平、垂直裁剪滑杆调整，可恢复默认；三个徽章——从素材库选、调大小、显示/隐藏，也可上传自己的图；称号底图与称号图标——只能从素材库选，可调大小与显示/隐藏，不能上传，也没有透明度；文案状态——PSD 的「正常状态 / 副标题状态」两个分组互斥显示；文字图层——内容、颜色、透明度与显示/隐藏。',
      '素材加载：安装包里只有清单和缩略图（名片 160px、干员名片素材 128px），选中原图时才在线从 GitCode 拉取；顺序为内存 → Cache Storage → GitCode raw API → 打包缩略图。断网或拉取失败会自动退回本地缩略图，仍可继续显示和编辑，但清晰度低于原图；联网后重选该素材可重新取原图。',
      '导出只支持 PNG（顶栏「导出 PNG」），按 PSD 尺寸合成并写入下载目录/下载列表；手机端用可拖拽底部编辑区与分区 chips，导出落系统相册。',
    ].join('\n'),
  },
  {
    id: 'audio-extract',
    title: '音频提取怎么用：选游戏目录、扫描 pak 建索引、搜索试听与导出 .wem / .wav',
    keywords: ['音频提取', '游戏目录', '选择游戏目录', '自动定位', 'pak', '索引', '建立索引', '扫描游戏包', '重新扫描', '刷新状态', '搜索', '试听', '导出', '导出当前筛选全部', 'wem', '.wem', 'wav', '.wav', 'vgmstream', '导出目录', 'DFAE-Audio', '音频导出', '音频在哪', 'Wwise'],
    content: [
      '音频提取仅 Windows 桌面版可用。流程：①点「选择游戏目录」或「自动定位」，目录应为类似 DeltaForce(2001918) 的游戏安装根目录（需能定位到 DeltaForce/Content/Paks 或 PackContent/Paks 等）；②点「扫描游戏包并建立音频索引」，首次约 20–60 秒，只读 pak 不改游戏文件，完成后可搜索、试听与导出，索引过期可重新扫描；③在搜索框输入关键词（搜索名称 / 路径 / pak，约 300ms 防抖）或按分类筛选，点「试听」由 vgmstream 解码播放；④单条「导出」或「导出当前筛选全部」（分批执行），面板会显示成功与失败数。',
      '导出结果：每条至少写入 .wem（原始 Wwise 音频）；当 vgmstream 可用且解码成功时，会同时生成可直接播放的 .wav。解码失败也会保留 .wem。试听依赖 vgmstream，没有它时不能试听，但不影响导出 .wem。',
      '默认导出目录是 系统「下载」/DFAE-Audio，可在页面导出目录处更改（以界面显示为准）。扫描/导出失败先看页面提示与「日志」页；提示缺少 Oodle 解压库时见对应排障条目。',
    ].join('\n'),
  },
  {
    id: 'audio-no-result',
    title: '音频提取没有结果 / 搜不到？先查游戏目录、索引状态与 Oodle',
    keywords: ['音频提取没有结果', '音频提取没有结果怎么办', '没有结果', '搜不到', '搜索为空', '空结果', '音频提取搜不到', '没有音频', '索引未就绪', '索引过期', '游戏目录', 'Oodle', 'oo2core', 'vgmstream', '试听失败', '导出失败', '排查', '重建索引', '重新扫描', '刷新状态', '索引'],
    content: [
      '音频提取搜不到结果时按顺序检查：①游戏目录是否已设置且有效——需要能看见 DeltaForce/Content/Paks 或 PackContent/Paks 等，换过安装位置要重新选择；②音频索引是否已建立且未过期——正在构建就等完成，未建立或过期就点扫描/重新扫描，旧索引对应旧游戏目录时不会自动包含新内容；③是否输入了过滤性关键词或选中了某分类——清空搜索并切回全部分类看总数；④若提示「没有找到游戏的 Oodle 解压库（DeltaForce/Binaries/Win64/oo2core_*_win64.dll）」，说明游戏目录不完整或选错：确认选的是完整游戏根目录，通过平台校验/修复游戏文件，不要随意替换来源不明的 DLL。',
      '试听失败并提示找不到 vgmstream：只影响试听与 .wav 解码，导出 .wem 仍可用；若导出后没有 .wav，多半是 vgmstream 不可用或该音频解码失败，检查日志。AI 素材助手或 MCP 返回 indexReady:false 时，也先到「音频提取」页选目录并建立索引。',
    ].join('\n'),
  },
  {
    id: 'image-extract',
    title: '图片提取：图标（PaperSprite）、图片/贴图（Texture2D）、文件夹树与预览/导出清晰度',
    keywords: ['图片提取', '图标提取', 'PaperSprite', 'Texture2D', '图集', '图标', '图片资源', '贴图', '文件夹树', '资源库', '粗分组', '分类', '染色', '预览', '缩略图', '导出PNG', '大图', 'mip', '清晰度', '双击', '分页', '选择', '导出所选', '导出当前筛选全部', '多选', 'DFAE-Icons'],
    content: [
      '图片提取仅 Windows 桌面版可用。选好游戏目录后点「扫描游戏资源」建立索引，索引分三类：icon 图标来自 PaperSprite，按 UV 从图集裁切，透明底、可染色；image 图片资源是 UI 图、道具图标、名片、横幅等 Texture2D，原样导出；texture 贴图是材质、地形、场景、角色、特效等 Texture2D，原样导出。',
      '浏览方式：类型分段为「全部 / 图标 / 图片」。「全部」与「图标」保持「分类胶囊 + 网格（每页 120）+ 详情」布局；点「图片」切到浏览式布局，左侧文件夹树为「资源库 → 图片资源 / 贴图 → 粗分组」，每类只有 7–9 个粗分组，配面包屑；右侧是缩略图列表、大图预览和导出。染色只作用于图标，图片与贴图锁定原色。',
      '搜索支持名称 / 路径模糊匹配（片段、跨下划线缩写、轻微错字）；双击缩略图或大图可打开独立大图窗口，支持缩放、平移、← → 切换与 Esc 关闭。',
      '清晰度差异：列表缩略图只解小 mip（约 256 边长），浏览主预览约 1400 边长；导出 PNG 解「最长边 ≤2048」的 mip 再按需缩小，因此预览清晰度与最终 PNG 可能不同，导出也不会为 4K 贴图整张解码。支持多选、导出所选与导出当前筛选全部，默认导出目录为 系统下载/DFAE-Icons，可在页内更改。',
    ].join('\n'),
  },
  {
    id: 'image-index',
    title: '图片索引 v5 升级与重建：旧索引只有图标、没有图片/贴图怎么办',
    keywords: ['图片索引', '索引升级', 'v5', '版本5', 'v5索引', '旧索引', '重建索引', '重新扫描', '只有图标', '没有图片', '没有贴图', '图片为空', '分类', '粗分组', 'imagesIndexed', '升级', '重分类', '索引过期', '游戏目录', 'needsRebuild'],
    content: [
      '当前图片索引版本是 v5，一份索引同时收录 icon（图标）、image（图片资源）与 texture（贴图），并按路径/名称关键词归到粗分组：图标约 7 组、图片资源 8 组、贴图 8 组，不再按目录拆成上百个细分类。',
      '读取旧索引时，v4 及更早版本会在本机就地重分类并升级到 v5，不重新扫描游戏包，所以升级很快。但旧版索引可能原本只扫描了图标，没有图片资源与贴图条目——即使版本号已升级，切到「图片」仍会没有内容或数量为 0；这时点索引区的「重新扫描」完整扫描一次游戏资源，图片与贴图才会被收录。',
      '如果更换过游戏目录或游戏更新后资源变了，索引会标为过期，也应重新扫描；索引 JSON 缓存在本机，下次打开直接可用。重新扫描耗时取决于 pak 数量与磁盘速度，首次可能要几分钟；扫描达到上限时不会穷尽所有图片，属于预期。',
      '如果只是搜索不到，先确认索引就绪、类型分段与文件夹树选对、搜索词能清空后再判断是否需要重建。',
    ].join('\n'),
  },
  {
    id: 'troubleshoot-index',
    title: '提取没有结果或 Oodle 缺失：索引、游戏目录与解包库排查',
    keywords: ['没有结果', '无结果', '搜不到', 'Oodle', 'oodle', 'oo2core', '解压库', '缺失', '找不到DLL', '游戏目录', '索引过期', '索引未就绪', '重建索引', '重新扫描', 'pak', '提取失败', '扫描失败', '日志', '排查', '音效提取', '图片提取', '音频提取', '尚未就绪'],
    content: [
      '音频 / 图片提取没有结果，优先查两件事：①对应页面（音频提取 / 图片提取）的索引是否「就绪」且未「过期」；②索引对应的游戏目录是否仍有效。首次使用必须先在页面里选择游戏目录并扫描建立索引；换过安装目录、换盘或游戏更新后应重新扫描，旧索引不会自动覆盖新目录。搜索框有词或分类/类型筛选时先清空再看。',
      '提示「没有找到游戏的 Oodle 解压库（DeltaForce/Binaries/Win64/oo2core_*_win64.dll）」：说明解包所需的官方 Oodle 库没找到，常见原因是游戏目录选错或游戏安装不完整。请确认选的是完整游戏安装根目录（其中能定位到 DeltaForce/Content/Paks 等），并通过游戏平台校验/修复文件补齐 Binaries/Win64；不要用来源不明的 DLL 替换。扫描或提取失败可在「日志」页看详细错误。',
      '音频提取与图片提取是本机专属模块：网页版、手机端以及不带这些模块的公开源码构建不会显示入口。AI 助手 / MCP 的搜索依赖同一份索引，返回 indexReady:false 时先到对应提取页建立索引。',
    ].join('\n'),
  },
  {
    id: 'troubleshoot-psd-kernel',
    title: 'PSD 旧图不更新 / 旧内核启动失败：重载 PSD 与旧手机排障',
    keywords: ['PSD旧图', '旧图', '重载PSD', '重载', 'PSD不更新', '旧缓存', 'settlement.psd', 'card.psd', '切页没更新', '启动失败', '旧内核', '旧手机', '旧安卓', '旧WebView', 'Chromium', '加载层', 'Cannot read property', 'host', 'of undefined', '白屏', '点不动', '内核', 'Android', '更新WebView', '兼容'],
    content: [
      'PSD 文件改了但图片编辑器仍是旧图：①开发或自行打包时先重新构建（PSD 作为带哈希的静态资源打包进产物，只改源文件或只重启旧包不会更新；构建后重新打开应用）；②在页面里点「重载 PSD」重新读取，PSD 解析结果常驻内存，只在「结算图 / 干员名片」之间切页签不会重新载入；③确认改的是应用实际使用的那份内置 PSD（结算图 pictures/settlement/settlement.psd，干员名片 pictures/card/card.psd），并排除旧 dist/安装包缓存。重载或撤销会清掉尚未导出的当前编辑。',
      '旧安卓机出现启动失败、停在加载层、白屏或界面「一团点不动」：常见于系统 WebView 内核过旧，不支持 CSS :state() 或 ElementInternals.shadowRoot（典型报错 Cannot read property host of undefined）。应用已做兼容：组件库门槛不满足时保留原生控件、补齐缺失的 shadowRoot 能力，并隔离升级异常；若仍无法启动，请更新 Android System WebView 与系统版本，或改用较新的设备 / Windows 桌面版，并复制启动诊断信息反馈。',
    ].join('\n'),
  },
  {
    id: 'ai-assistant',
    title: 'AI 素材助手悬浮球：配置 API 地址、模型、Key，让它调用工具搜索和导出素材',
    keywords: ['AI 素材助手', 'AI助手', 'AI 助手', '悬浮球', '素材助手', '右下角', 'API地址', 'API 地址', 'API Key', 'Key', '模型', '模型列表', '拉取模型列表', '/models', 'deepseek-flash', 'deepseek-v4-pro', 'chat/completions', '/chat/completions', 'OpenAI兼容', 'OpenAI', 'function calling', '工具调用', '搜索素材', '导出素材', '新对话', '停止生成', '配置', 'DeepSeek', 'Ollama', '本地模型', '设置按钮', '密钥', '控制软件', '操作软件', '打开页面', '切换动画', '播放', '暂停', '主题', '超链接', '链接', 'deeplink', '试听', '预览'],
    content: [
      '入口：仅 Windows 桌面版在右下角显示圆形「素材助手」悬浮球（网页版与手机端不加载）。点击打开面板，可新对话、查看工具调用记录、停止生成，并在设置里配置 API 与 MCP。',
      '模型配置：默认已填 DeepSeek 官方地址 https://api.deepseek.com 与模型 deepseek-flash，通常只需填 DeepSeek API Key。要换模型时点模型输入框右侧的「拉取模型列表」（GET <API 地址>/models；带 /v1 的地址在 /v1/models 404 时会回退到去掉 /v1 的 /models），并在下拉框里选择模型——选择只回填输入框，点「保存」才生效。也可改为其他 OpenAI 兼容地址（如 https://api.openai.com/v1 或本机 http://127.0.0.1:11434/v1）；请求发往「API 地址 + /chat/completions」（已以它结尾则不重复拼接），使用非流式 chat/completions 与 function calling，不支持 Responses API 或原生 Anthropic 格式的端点。本机回环地址可不填 Key，适合 Ollama 等本地服务；Key 存在主进程配置中，界面只显示末 4 位。',
      '用法：直接提问，如“找一下某某音效并导出”。模型会先查索引状态并调用搜索工具取得真实 id；只有你明确要求导出时才调用提取工具，把文件写入「音频提取 / 图片提取」页设置的导出目录，以返回的 outDir、saved、failed 为准；索引未建时会提示先去建索引。问功能或排障会先查本帮助库。单次请求 90 秒超时、工具循环默认最多 10 轮（设置里可改 1–50，轮数用尽会追加一次禁止工具的收尾回答）；对话历史仅当前会话有效。',
      '控制软件与对话链接：可以明确要求它“打开设置页 / 打开图片编辑器 / 播放或暂停动画 / 切换到某某动画 / 试听某条音频 / 切换浅色或深色主题”，它会调用 perform_app_action 操作真实界面并等待结果；切换动画前可用 list_animations 查可用的动画 key。搜索与帮助结果自带 dfae:// 应用内链接（如 [试听这个音效](dfae://audio/...) 或 [打开设置](dfae://page/settings)），在回答气泡里显示为可点击超链接：点应用内链接会跳到对应页面或定位 / 试听素材并收起面板，http(s) 外链用系统浏览器打开。',
    ].join('\n'),
  },
  {
    id: 'mcp-service',
    title: 'MCP 服务：仅本机 127.0.0.1、默认端口 38175、路径 /mcp，可配置端口与访问令牌',
    keywords: ['MCP', 'MCP服务', 'mcp-server', '127.0.0.1', '38175', '/mcp', '端口', '访问令牌', 'token', 'Bearer', 'x-api-key', 'Streamable HTTP', 'JSON-RPC', '外部客户端', '客户端配置', '复制 MCP 配置', '工具', 'search_audio_assets', 'extract_audio_assets', 'search_image_assets', 'extract_image_assets', 'search_app_help', 'get_extraction_status', 'perform_app_action', 'list_animations', '控制软件', 'health', '连接失败', '鉴权'],
    content: [
      '桌面版默认启用本机 MCP 服务。它只监听 127.0.0.1，默认端口 38175、路径 /mcp；端口被占用会依次尝试后续端口，以面板显示的实际地址为准。可改端口与访问令牌，保存后自动重启。',
      '客户端地址：http://127.0.0.1:38175/mcp。设了访问令牌时请求头带 Authorization: Bearer <访问令牌>（也接受 x-api-key）。传输为 Streamable HTTP 上的 JSON-RPC 2.0：POST /mcp、Content-Type: application/json，不支持 SSE。只接受 Host 为 127.0.0.1 或 localhost 的本机请求。',
      '工具（共 7 个）：get_extraction_status 查索引与目录；search_audio_assets / extract_audio_assets 搜索与导出音频（最多 20 条，可选解码 WAV）；search_image_assets / extract_image_assets 搜索与导出图标/图片/贴图（最多 30 条，支持 kind 与图标 tint）；search_app_help 查帮助；perform_app_action 在用户明确要求时操作软件界面（list_pages / list_animations 查询，navigate 打开页面，preview_audio / preview_image 预览素材，play_pause 播放暂停，switch_animation 切换动画，set_theme 切换主题）。搜索只读、导出写盘；结果写入对应提取页的导出目录，返回 saved、failed、outDir；未建索引返回 indexReady:false。搜索结果里的 deeplink 是应用内 dfae:// 链接。',
    ].join('\n'),
  },
  {
    id: 'shortcuts',
    title: '快捷键：空格播放/暂停、/ 或 Ctrl+K 打开画廊、1–9 直选、Ctrl+B 折叠侧栏',
    keywords: ['快捷键', '键盘', '空格', '播放', '暂停', '重播', '/', 'Ctrl+K', 'Ctrl K', '画廊', '动画画廊', '1-9', '1–9', '数字键', 'Ctrl+B', '侧栏', '侧边栏', '折叠', '收起', '展开', 'Esc', '搜索', '按键', '热键'],
    content: [
      '空格：在动画编辑器播放 / 暂停；停在最后一帧时再按播放会从头重播。焦点在输入框、下拉框、文本域或按钮上时不触发，画廊打开或仍在主页时也不触发。',
      '/ 或 Ctrl+K：在主页或动画编辑器打开动画画廊（/ 在输入框内不触发；在日志、设置等其它页面不接管）。打开后：方向键在卡片间移动，Enter 切换，Home / End 跳到首尾，Esc 关闭；搜索框为空时按 1–9 直接切换到对应卡片，开始输入搜索词后数字键归搜索框。',
      'Ctrl+B：展开 / 收起 Windows 桌面端的侧边导航栏；焦点在输入控件里不触发，手机端没有桌面侧栏、不生效。设置页里的「侧边栏默认展开」决定下次启动的默认状态，Ctrl+B 只改当前会话。',
      '提示：快捷键不生效时先点一下页面空白处移开输入焦点；不同页面的局部快捷键可能不同（例如图片提取的 / 或 Ctrl+K 用于聚焦搜索）。',
    ].join('\n'),
  },
];

const HELP_SUMMARY = [
  '本应用面向社区作者。Windows 页面有主页、动画编辑器、图片编辑器、音频提取、图片提取、日志、下载列表与设置，关于与更新在设置页；手机底栏仅主页、动画编辑器、图片编辑器、日志、设置。',
  '动画编辑器可改文字、图层颜色与透明度、主题色、图标及选项、位置暴露时长、大战场预设；每套可上传音效、调 0–200% 音量、试听与恢复内置，编辑不落盘。',
  '不透明可导 MP4/AVI；透明背景锁定透明 AVI（32 位 BGRA、alpha 直通），合成软件外只显黑底。MP4 按 H.264 → VP9 离线 → 兼容录制降级（实时，可能成 .webm）；非透明 AVI 可退 MJPEG。并行导出 1–4 路（手机、SVG 光栅化或缩放恒 1 路），设置页可开关。',
  '图片编辑器只编辑内置 PSD、只导出 PNG：结算图可换背景、改文字、选 190 张名片或上传并做等比/自由/透视；干员名片可换背景、三个徽章、素材库称号（不可上传、无透明度）、文案状态与文字。原图在线加载，失败回退缩略图。',
  '音频提取先选游戏目录、扫描 pak 建索引，再搜索、试听、导出（.wem，可解码时另有 .wav）。图片提取含图标（图集裁切、可染色）、图片资源与贴图（原样导出）；预览解小 mip，导出解大 mip。索引 v5 就地升级，旧纯图标索引需重扫；两页仅桌面可用。',
  '排障：无结果先查游戏目录与索引；Oodle 库缺失需选对完整目录并修复游戏；透明视频发黑是播放器不认 alpha；导出成 .webm 是兼容录制；PSD 旧图需重新构建并点重载 PSD；旧安卓内核启动失败应更新 WebView 或换设备。',
  'AI 悬浮球走 OpenAI 兼容 /chat/completions，配 API 地址、模型与 Key 后可查状态、搜索、查帮助，明确要求时导出到提取设置目录。MCP 默认启用，仅本机 127.0.0.1:38175 的 /mcp，可配端口与令牌，共用工具，未建索引返回 indexReady:false。',
  '快捷键：空格播放/暂停，/ 或 Ctrl+K 开画廊，画廊内 1–9 直选，Ctrl+B 收展侧栏。',
].join('\n');

/* ------------------------------------------------------------------------- */
/* 检索实现                                                                   */
/* ------------------------------------------------------------------------- */

const HAN_RUN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/;
const QUERY_CHUNK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+|[a-z0-9_][a-z0-9_+./-]*/g;

function normalizeText(value) {
  let s = String(value == null ? '' : value);
  try { s = s.normalize('NFKC'); } catch (e) { /* 旧环境没有 normalize 也能用 */ }
  return s.toLowerCase();
}

function clipContent(text, max) {
  const chars = Array.from(String(text == null ? '' : text));
  const limit = Math.max(1, Math.floor(max || MAX_CONTENT_CHARS));
  if (chars.length <= limit) return chars.join('');
  return chars.slice(0, limit - 1).join('') + '…';
}

/** 把查询拆成带权重的检索词：英文/数字词、连续汉字片段（整段 + 二元片段；单字查询按单字）。 */
function tokenizeQuery(query) {
  const q = normalizeText(query);
  const raw = q.match(QUERY_CHUNK_RE) || [];
  const weights = new Map();
  const add = (token, weight) => {
    if (!token) return;
    const prev = weights.get(token) || 0;
    if (weight > prev) weights.set(token, weight);
  };
  for (const chunk of raw) {
    if (HAN_RUN_RE.test(chunk)) {
      const len = chunk.length;
      if (len === 1) {
        add(chunk, 1.2);
        continue;
      }
      add(chunk, 4);
      for (let i = 0; i < len - 1; i++) add(chunk.slice(i, i + 2), 1.6);
    } else {
      const word = chunk.replace(/[.+/-]+$/g, '');
      if (!word) continue;
      add(word, word.length === 1 ? 1 : 2.2);
      if (/[+/._-]/.test(word)) {
        for (const part of word.split(/[+/._-]+/)) {
          if (!part) continue;
          add(part, part.length === 1 ? 0.6 : 1.4);
        }
      }
    }
  }
  const tokens = [];
  for (const [token, weight] of weights) tokens.push({ token, weight });
  return tokens;
}

/** 归一化整句，用于整句命中的额外加分（只保留词与单个空格）。 */
function phraseOf(query) {
  const q = normalizeText(query).replace(/[^a-z0-9_+/\-\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\s]+/g, ' ');
  return q.replace(/\s+/g, ' ').trim();
}

const HELP_INDEX = HELP_ENTRIES.map((entry, order) => ({
  entry,
  order,
  title: normalizeText(entry.title),
  keywords: entry.keywords.map(normalizeText).join('\n'),
  content: normalizeText(entry.content),
}));

function scoreHelpIndex(hit, tokens, phrase) {
  let titleScore = 0;
  let keywordScore = 0;
  let contentScore = 0;
  for (const { token, weight } of tokens) {
    if (hit.title.includes(token)) titleScore += FIELD_WEIGHT.title * weight;
    if (hit.keywords.includes(token)) keywordScore += FIELD_WEIGHT.keywords * weight;
    if (hit.content.includes(token)) contentScore += FIELD_WEIGHT.content * weight;
  }
  if (phrase) {
    if (hit.title.includes(phrase)) titleScore += PHRASE_BONUS.title;
    else if (hit.keywords.includes(phrase)) keywordScore += PHRASE_BONUS.keywords;
    else if (hit.content.includes(phrase)) contentScore += PHRASE_BONUS.content;
  }
  return { titleScore, keywordScore, contentScore, score: titleScore + keywordScore + contentScore };
}

/**
 * 搜索帮助知识库。
 * @param {string} query 用户问题或关键词
 * @param {number} [limit=4] 最多返回条数
 * @returns {{ total: number, items: Array<{ id: string, title: string, content: string }> }}
 */
function searchHelp(query, limit = DEFAULT_LIMIT) {
  const empty = { total: 0, items: [] };
  if (query == null) return empty;
  const queryText = String(query).trim();
  if (!queryText) return empty;
  const tokens = tokenizeQuery(queryText);
  if (!tokens.length) return empty;

  let max = DEFAULT_LIMIT;
  if (limit !== undefined && limit !== null && limit !== '') {
    const n = Number(limit);
    if (Number.isFinite(n)) max = Math.max(0, Math.floor(n));
  }
  const phrase = phraseOf(queryText);
  const scored = [];
  for (const hit of HELP_INDEX) {
    const result = scoreHelpIndex(hit, tokens, phrase);
    if (result.score > 0) {
      scored.push({
        hit,
        score: result.score,
        titleScore: result.titleScore,
        keywordScore: result.keywordScore,
        contentScore: result.contentScore,
      });
    }
  }
  scored.sort((a, b) =>
    (b.score - a.score)
    || (b.titleScore - a.titleScore)
    || (b.keywordScore - a.keywordScore)
    || (b.contentScore - a.contentScore)
    || (a.hit.order - b.hit.order));
  const top = scored.slice(0, Math.min(max, scored.length));
  return {
    total: scored.length,
    items: top.map(({ hit }) => ({
      id: hit.entry.id,
      title: hit.entry.title,
      content: clipContent(hit.entry.content, MAX_CONTENT_CHARS),
    })),
  };
}

module.exports = { HELP_ENTRIES, HELP_SUMMARY, searchHelp };
