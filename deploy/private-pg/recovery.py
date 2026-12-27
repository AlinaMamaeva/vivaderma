"""Offline only. Verify against independently held digest before decrypting.
Never pipe partially decrypted content to a restore process."""
import argparse,hashlib,hmac,os,pathlib,subprocess,tempfile
p=argparse.ArgumentParser()
for k in ('archive','sha256','certificate','private_key','output'):p.add_argument(k)
a=p.parse_args()
os.umask(0o077)
src=pathlib.Path(a.archive)
dest=pathlib.Path(a.output)
if dest.parent.stat().st_mode&0o077 or pathlib.Path(a.private_key).stat().st_mode&0o077:raise SystemExit('Require private destination directory and protected key')
with src.open('rb') as f:
 if not hmac.compare_digest(hashlib.file_digest(f,'sha256').hexdigest(),a.sha256):raise SystemExit('Backup digest mismatch')
 f.seek(0)
 with tempfile.TemporaryDirectory(dir=dest.parent) as d:
  temp=pathlib.Path(d)/'database.dump'
  subprocess.run(['openssl','cms','-decrypt','-binary','-inform','DER','-recip',a.certificate,'-inkey',a.private_key,'-out',str(temp)],stdin=f,check=True)
  subprocess.run(['pg_restore','--list',str(temp)],stdout=subprocess.DEVNULL,check=True)
  os.link(temp,dest)
