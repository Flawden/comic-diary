"""Build from a clean Git archive, not local ignored files or private QA state."""
import datetime
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
from policy import verify_source, need


def build():
    def git(*args): return subprocess.check_output(['git', *args], stderr=subprocess.DEVNULL)
    identity=verify_source(git)
    with tempfile.TemporaryDirectory(prefix='holiday-clean-build-') as directory:
        archive=git('archive', '--format=tar', 'HEAD')
        with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
            tar.extractall(directory, filter='data')
        tag='holiday-qa:'+identity['sha']
        subprocess.run(['docker','build','--build-arg','COMIC_DIARY_BUILD_SHA='+identity['sha'],
                        '--build-arg','COMIC_DIARY_BUILD_CREATED='+datetime.datetime.now(datetime.timezone.utc).isoformat(),
                        '-t',tag,directory],check=True,stdout=sys.stderr,stderr=sys.stderr)
    image=json.loads(subprocess.check_output(['docker','image','inspect',tag],text=True))[0]
    need(image['Config']['Labels']['org.opencontainers.image.revision'] == identity['sha'],'BUILT_IMAGE_IDENTITY_MISMATCH')
    result={**identity,'imageId':image['Id']}
    path=Path('.qa/holiday/built-image.json');path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(result))
    print(json.dumps(result))


if __name__ == '__main__': build()
