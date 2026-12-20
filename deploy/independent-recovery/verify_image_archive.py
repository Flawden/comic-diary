"""Verify a Docker OCI image export without extracting or trusting tags.
Docker 29 containerd image IDs here are OCI index digests, not config digests.
Only the locally exported linux/amd64 payload is promised, not all platforms.
"""
import argparse,gzip,hashlib,json,re,tarfile
from pathlib import Path


def verify(path, expected):
    blobs={};documents={};seen=set();count=0
    with tarfile.open(path,'r|gz') as archive:
        for member in archive:
            if member.name in seen or member.name.startswith('/') or '..' in Path(member.name).parts:
                raise ValueError('UNSAFE_OR_DUPLICATE_MEMBER')
            seen.add(member.name)
            if member.isdir():continue
            if not member.isfile():raise ValueError('NONREGULAR_MEMBER')
            stream=archive.extractfile(member);digest=hashlib.sha256();small=[]
            while block:=stream.read(1024*1024):
                digest.update(block)
                if member.size<1024*1024:small.append(block)
            if member.name.startswith('blobs/sha256/'):
                identity=member.name.rsplit('/',1)[1]
                if not re.fullmatch('[a-f0-9]{64}',identity) or digest.hexdigest()!=identity:
                    raise ValueError('BLOB_SHA256_MISMATCH')
                blobs['sha256:'+identity]=member.size;count+=1
            if small:
                try:documents[member.name]=json.loads(b''.join(small))
                except (ValueError,UnicodeDecodeError):pass
    index=documents['index.json']
    if {x['digest'] for x in index['manifests']}!=set(expected):raise ValueError('EXACT_INDEX_SET_MISMATCH')
    platform=[]
    for digest in expected:
        if digest not in blobs:raise ValueError('MISSING_ROOT_INDEX')
        doc=documents['blobs/sha256/'+digest.split(':')[1]]
        selected=[x for x in doc.get('manifests',[]) if x.get('platform',{}).get('os')=='linux' and x.get('platform',{}).get('architecture')=='amd64']
        if not selected:raise ValueError('LINUX_AMD64_MANIFEST_REQUIRED')
        for desc in selected:
            key=desc['digest']
            if key not in blobs:raise ValueError('MISSING_PLATFORM_MANIFEST')
            manifest=documents['blobs/sha256/'+key.split(':')[1]]
            for blob in [manifest['config'],*manifest['layers']]:
                if blob['digest'] not in blobs or blobs[blob['digest']]!=blob['size']:
                    raise ValueError('MISSING_OR_WRONG_PAYLOAD')
            platform.append({'imageId':digest,'manifestDigest':key,'payloadVerified':True})
    rawhash=hashlib.sha256();size=0
    with gzip.open(path,'rb') as raw:
        while block:=raw.read(1024*1024):rawhash.update(block);size+=len(block)
    with Path(path).open('rb') as stream:compressed=hashlib.file_digest(stream,'sha256').hexdigest()
    return {'status':'PASS_OFFHOST_OCI_ARCHIVE_INTEGRITY','platform':'linux/amd64','allExportedBlobsVerified':count,'images':platform,'rawBytes':size,'rawSHA256':rawhash.hexdigest(),'gzipBytes':Path(path).stat().st_size,'gzipSHA256':compressed,'dockerLoadInCleanEngineTested':False}

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('archive');parser.add_argument('imagesJson');args=parser.parse_args()
    value=json.loads(Path(args.imagesJson).read_text());print(json.dumps(verify(args.archive,[x['Id'] for x in value['images']]),indent=2))
