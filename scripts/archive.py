"""Create and rebuild a UTF-8 source archive using only project sources and dependencies."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import os, shutil, subprocess, tempfile, sys, json

project = Path(__file__).resolve().parents[1]
os.chdir(project)
version = json.loads(Path("package.json").read_text())["version"]
files = []
for name in ['README.md', 'LICENSE', '.github', '.gitignore', '.prettierrc.json', 'samples', 'src', 'tests', 'main',
             'extension', 'package-lock.json', 'package.json', 'assets', 'scripts', 'docs']:
    p = Path(name)
    for item in sorted(p.rglob('*') if p.is_dir() else [p]):
        if item.is_file() and not item.is_symlink() and item.name != '.DS_Store' and '__pycache__' not in item.parts:
            files.append(item)

with tempfile.TemporaryDirectory(prefix='pichub-clean-build-') as workspace:
    target = Path(workspace)
    out = target/f'PICHUB-{version}-source.zip'
    with ZipFile(out, 'w', compression=ZIP_DEFLATED, compresslevel=8) as bundle:
        for item in files:
            bundle.write(item, 'pichub/'+item.as_posix())
    with ZipFile(out) as bundle:
        assert not bundle.testzip()
        assert 'pichub/docs/需求验证.csv' in bundle.namelist()
        assert not any(n.endswith('.asar') for n in bundle.namelist())
        assert len(files) == len(bundle.namelist())
        bundle.extractall(target)
        for item in files:
            assert item.read_bytes() == (target/'pichub'/item).read_bytes()
    print(len(files), 'source files matched byte for byte. Zip size', out.stat().st_size, flush=True)
    for args in [['ci','--ignore-scripts','--no-audit','--no-fund']+sys.argv[1:],['run','build'],['test']]:
        subprocess.run(['npm']+args, cwd=target/'pichub', check=True)
    for name in ['App.js','App.css','brand.svg','index.html']:
        assert (target/'pichub/ui'/name).read_bytes()==(project/'ui'/name).read_bytes(),name
    print('Clean build UI matches packaged app.', flush=True)
    (project/'dist').mkdir(exist_ok=True)
    shutil.copy2(out, project/'dist'/out.name)
