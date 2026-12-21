"""Future production timer entrypoint; authority remains separately approved."""
import json
from pathlib import Path
import sys
from backup_adapter import authority
import quota_monitor
sys.path.insert(0,'/opt/dracoteka-backup/tools')
import cloud_entry
import notify
import keeper_transport as keeper


def main():
    authority(False)  # No cloud action or alert from an unapproved production writer.
    try:
        quota_monitor.main()  # Reuses G3 durable 70/85/read-failure notifications.
        q=quota_monitor.fetch()
        root=Path('/opt/dracoteka-backup/production')
        state=json.loads((root/'last-success.json').read_text())
        backup=root/state['backup']
        size=sum(p.stat().st_size for p in backup.iterdir() if p.is_file())
        if q.get('free',0)<size*1.1+2*1024**3:
            raise RuntimeError('INSUFFICIENT_CLOUD_RESERVE_NO_PRUNE')
        notify.flush(notify.ROOT,keeper.read_json(notify.CONFIG,private=True),keeper.send)
        cloud_entry.main('production')
    except BaseException:
        notify.enqueue(notify.ROOT,'production','CLOUD_DELIVERY_FAILED')
        try:notify.flush(notify.ROOT,keeper.read_json(notify.CONFIG,private=True),keeper.send)
        except Exception:pass  # Existing durable queue is retried on the next timer.
        raise


if __name__=='__main__':
    try:main()
    except BaseException:
        print('PRODUCTION_CLOUD_STOP_NO_SECRET_DIAGNOSTICS',file=sys.stderr)
        raise SystemExit(1)
