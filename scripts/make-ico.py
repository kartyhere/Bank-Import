"""Builds build/icon.ico (16 to 256 px) from build/icon.png. Run: python3 scripts/make-ico.py"""
from pathlib import Path
from PIL import Image
root = Path(__file__).resolve().parent.parent / 'build'
img = Image.open(root / 'icon.png').convert('RGBA')
img.save(root / 'icon.ico', sizes=[(s, s) for s in (16, 20, 24, 32, 40, 48, 64, 128, 256)])
print('icon.ico written')
