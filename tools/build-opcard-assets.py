#!/usr/bin/env python3
"""把 DFAsset 仓库里的干员名片素材(徽章 / 称号底图 / 称号图标)压成图片编辑器用的 WebP 与清单。

用法:
    python tools/build-opcard-assets.py                  # 直接走 GitCode API 在线拉取
    python tools/build-opcard-assets.py --root <DFAsset> # 用本地克隆的仓库目录(离线)

输入(仓库内路径):
    HeroBadge/BadgeSprites/*.png     256x256 徽章图标(465 张)
    HeroTitle/TitleBase/*.png        896x192 称号底图(70 张)
    HeroTitle/TitleIcon/*.png        304x304 称号图标(117 张)

输出:
    pictures/opcard/thumbs/{badges,titleBases,titleIcons}/*.webp   选择器缩略图(约 3MB)
    pictures/opcard/manifest.json                                  { id, label, group, path, thumb, width, height }

原图不随包发布:选中时由 src/opcard-remote.ts 从 GitCode raw API 拉取(带 Cache Storage),
断网回退本地缩略图 —— 与名片(Card)同一套方案。新增素材时重跑本脚本即可。
"""
import argparse, io, json, os, re, sys, time, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from PIL import Image

REPO = 'TFR-Studios/DFAsset'
REF = 'main'
API = 'https://api.gitcode.com/api/v5/repos/' + REPO
MAX_BADGE = 128
MAX_ICON = 128
MAX_BASE_W = 320

KINDS = [
    ('badges', 'HeroBadge/BadgeSprites'),
    ('titleBases', 'HeroTitle/TitleBase'),
    ('titleIcons', 'HeroTitle/TitleIcon'),
]


def fetch(url: str, binary: bool = False):
    req = urllib.request.Request(url, headers={'User-Agent': 'dfae-opcard-assets/1.0'})
    delay = 2.0
    for attempt in range(8):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            return data if binary else json.loads(data.decode('utf-8'))
        except urllib.error.HTTPError as exc:
            if exc.code in (429, 503, 502) and attempt < 7:
                wait = delay
                retry_after = exc.headers.get('Retry-After') if exc.headers else None
                if retry_after and retry_after.isdigit():
                    wait = max(wait, float(retry_after))
                time.sleep(wait)
                delay = min(delay * 1.8, 20.0)
                continue
            if attempt == 7:
                raise
        except Exception as exc:  # noqa: BLE001 - 网络抖动重试
            if attempt == 7:
                raise
            time.sleep(delay)
            delay = min(delay * 1.8, 20.0)


def label_of(kind: str, stem: str) -> str:
    s = stem
    for pre in ('Title_RegionBase_', 'Title_RegionIcon_', 'Title_Base_', 'Title_Icon_', 'Badge_'):
        if s.startswith(pre):
            s = s[len(pre):]
            break
    return s.replace('_', ' ').strip() or stem


def group_of(kind: str, stem: str) -> str:
    parts = stem.split('_')
    if kind == 'badges':
        return parts[1] if len(parts) > 1 else '其他'
    if kind == 'titleBases':
        return 'RegionBase' if stem.startswith('Title_RegionBase_') else ('Base' if stem.startswith('Title_Base_') else '其他')
    return 'RegionIcon' if stem.startswith('Title_RegionIcon_') else ('Icon' if stem.startswith('Title_Icon_') else '其他')


def thumb(full: Path, dest: Path, kind: str) -> None:
    im = Image.open(full).convert('RGBA')
    if kind == 'titleBases':
        w = min(MAX_BASE_W, im.width)
        h = max(1, round(im.height * w / im.width))
    else:
        limit = MAX_BADGE if kind == 'badges' else MAX_ICON
        scale = min(1.0, limit / max(im.width, im.height))
        w = max(1, round(im.width * scale))
        h = max(1, round(im.height * scale))
    im = im.resize((w, h), Image.LANCZOS)
    dest.parent.mkdir(parents=True, exist_ok=True)
    im.save(dest, 'WEBP', quality=82, method=6)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', help='本地 DFAsset 仓库根目录(离线模式;缺省走 GitCode API)')
    ap.add_argument('--out', default='pictures/opcard')
    ap.add_argument('--cache', default='.cache/opcard-src')
    ap.add_argument('--workers', type=int, default=3)
    args = ap.parse_args()
    root = Path(args.root) if args.root else None
    out = Path(args.out)
    cache = Path(args.cache)
    out.mkdir(parents=True, exist_ok=True)
    manifest = {'repo': REPO, 'ref': REF}
    for kind, rel in KINDS:
        if root:
            files = sorted((root / rel).glob('*.png'))
            entries = [(f.stem, f, 0, 0) for f in files]
        else:
            listing = fetch(API + '/contents/' + rel + '?ref=' + REF)
            names = sorted(i['name'] for i in listing if i.get('type') == 'file' and i['name'].lower().endswith('.png'))
            entries = [(Path(n).stem, None, 0, 0) for n in names]
        print(kind, len(entries), '张')
        # 下载到缓存目录(已存在且非空则跳过)
        cache_dir = cache / rel
        cache_dir.mkdir(parents=True, exist_ok=True)

        def grab(item):
            stem, local, _w, _h = item
            dest = cache_dir / (stem + '.png')
            if dest.exists() and dest.stat().st_size > 0:
                return dest
            if local is not None:
                return local
            try:
                data = fetch(API + '/raw/' + rel + '/' + stem + '.png?ref=' + REF, binary=True)
            except Exception as exc:  # noqa: BLE001 - 单个文件失败不拖垮整批
                print('  跳过', stem, exc, file=sys.stderr, flush=True)
                return None
            if not data or len(data) < 64:
                return None
            dest.write_bytes(data)
            return dest

        done = {'n': 0}

        def grab_logged(item):
            path = grab(item)
            done['n'] += 1
            if done['n'] % 50 == 0:
                print('  已下载', done['n'], '/', len(entries), flush=True)
            return path

        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            paths = list(pool.map(grab_logged, entries))
        # 429 抖掉的零星文件:再跑几轮补齐(每轮间隔递增)
        for round_no in range(5):
            missing = [i for i, p0 in enumerate(paths) if p0 is None]
            if not missing:
                break
            print('  补下载', len(missing), '个(第', round_no + 1, '轮)', flush=True)
            time.sleep(5 + round_no * 5)
            for i in missing:
                paths[i] = grab(entries[i])
        failed = [entries[i][0] for i, p0 in enumerate(paths) if p0 is None]
        if failed:
            print('  仍未下载:', len(failed), failed[:8], file=sys.stderr)
        keep = [i for i, p0 in enumerate(paths) if p0 is not None]
        entries2 = [entries[i] for i in keep]
        paths2 = [paths[i] for i in keep]
        rows = []
        thumb_dir = out / 'thumbs' / kind
        thumb_dir.mkdir(parents=True, exist_ok=True)
        # 清理上一轮的缩略图,避免素材改名后残留
        for old in thumb_dir.glob('*.webp'):
            old.unlink()
        for (stem, _local, _w, _h), full in zip(entries2, paths2):
            with Image.open(full) as im:
                width, height = im.size
            dest = thumb_dir / (stem + '.webp')
            thumb(full, dest, kind)
            rows.append({
                'id': stem,
                'label': label_of(kind, stem),
                'group': group_of(kind, stem),
                'path': rel + '/' + stem + '.png',
                'thumb': 'thumbs/' + kind + '/' + stem + '.webp',
                'width': width,
                'height': height,
            })
        manifest[kind] = rows
        print('  缩略图', len(rows), '张 →', thumb_dir, flush=True)
    (out / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    size = sum(p.stat().st_size for p in (out / 'thumbs').rglob('*.webp'))
    print('manifest →', out / 'manifest.json', '缩略图合计', round(size / 1048576, 2), 'MB')


if __name__ == '__main__':
    main()