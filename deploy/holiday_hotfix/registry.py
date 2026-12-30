"""Fail closed: only authenticated GHCR404 proves a SHA tag is absent."""
import base64
import json
import os
import re
import sys
from urllib.error import HTTPError
from urllib.request import Request, HTTPRedirectHandler, build_opener


def require_absent(sha, token, request):
    if not isinstance(sha,str) or not re.fullmatch(r'[a-f0-9]{40}',sha) or not token:
        raise ValueError('EXACT_SHA_AND_REGISTRY_CREDENTIAL_REQUIRED')
    try:
        auth=base64.b64encode(('Flawden:'+token).encode()).decode()
        payload=json.loads(request(Request('https://ghcr.io/token?service=ghcr.io&scope=repository:flawden/comic-diary:pull',headers={'Authorization':'Basic '+auth})))
        bearer=payload.get('token')
        if not isinstance(bearer,str) or not 1<=len(bearer)<=16384:raise ValueError('REGISTRY_AUTH_FAILED')
        try:
            request(Request('https://ghcr.io/v2/flawden/comic-diary/manifests/'+sha,method='HEAD',headers={
                'Authorization':'Bearer '+bearer,'Accept':'application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json'}))
        except HTTPError as error:
            if error.code==404:return True
            raise ValueError('REGISTRY_LOOKUP_UNCERTAIN') from None
        raise ValueError('IMMUTABLE_SHA_TAG_ALREADY_EXISTS')
    except ValueError:raise
    except Exception:raise ValueError('REGISTRY_LOOKUP_UNCERTAIN') from None


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        raise ValueError('REGISTRY_REDIRECT_REFUSED')


if __name__=='__main__':
    try:
        opener=build_opener(NoRedirect)
        def request(req):
            with opener.open(req,timeout=30) as response:return response.read(65537)
        require_absent(sys.argv[1],os.environ.get('GHCR_TOKEN'),request)
        print('AUTHENTICATED_SHA_TAG_ABSENCE_CONFIRMED')
    except Exception:
        print('STOP: SHA tag exists or registry absence cannot be verified',file=sys.stderr)
        raise SystemExit(1)
