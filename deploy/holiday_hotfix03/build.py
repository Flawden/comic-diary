"""Build from a clean Git archive, not local ignored files or private QA state."""
import datetime
import argparse
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
from qa import verify_source, need


def build(controller_only=False):
    def git(*args): return subprocess.check_output(['git', *args], stderr=subprocess.DEVNULL)
    identity=verify_source(git)
    with tempfile.TemporaryDirectory(prefix='holiday-clean-build-') as directory:
        archive=git('archive', '--format=tar', 'HEAD')
        with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
            tar.extractall(directory, filter='data')
        tag='holiday03-qa:'+identity['sha']
        if not controller_only:
            subprocess.run(['docker','build','--build-arg','COMIC_DIARY_BUILD_SHA='+identity['sha'],
                        '--build-arg','COMIC_DIARY_BUILD_CREATED='+datetime.datetime.now(datetime.timezone.utc).isoformat(),
                        '-t',tag,directory],check=True,stdout=sys.stderr,stderr=sys.stderr,timeout=1200)
        controller='holiday03-qa-controller:'+identity['sha']
        subprocess.run(['docker','build','--build-arg','COMIC_DIARY_BUILD_SHA='+identity['sha'],
                        '-f',str(Path(directory)/'deploy/holiday_hotfix/qa-controller.Dockerfile'),'-t',controller,directory],
                       check=True,stdout=sys.stderr,stderr=sys.stderr,timeout=1200)
    control=json.loads(subprocess.check_output(['docker','image','inspect',controller],text=True))[0]
    need(control['Config']['Labels']['org.dracoteka.holiday-qa.sha'] == identity['sha'],'BUILT_CONTROLLER_IDENTITY_MISMATCH')
    result={**identity,'controllerImageId':control['Id']}
    if not controller_only:
        image=json.loads(subprocess.check_output(['docker','image','inspect',tag],text=True))[0]
        need(image['Config']['Labels']['org.opencontainers.image.revision'] == identity['sha'],'BUILT_IMAGE_IDENTITY_MISMATCH')
        result['imageId']=image['Id']
    path=Path('.qa/holiday03/built-image.json');path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(result))
    print(json.dumps(result))


if __name__ == '__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--controller-only',action='store_true')
    build(parser.parse_args().controller_only)
