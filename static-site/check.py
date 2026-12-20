import http.server as hs, threading, functools, sys, os, subprocess, time, math, http.client, concurrent.futures as cf
from pathlib import Path
root=Path(sys.argv[1]).resolve()
class Static(hs.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
 def end_headers(self):
  self.send_header("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; media-src 'self'; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'")
  self.send_header("X-Content-Type-Options","nosniff")
  self.send_header("Referrer-Policy","no-referrer")
  super().end_headers()
 def send_error(self,code,message=None,explain=None):
  if code!=404:return super().send_error(code,message,explain)
  self.send_response(404);self.send_header('Content-Type','text/html');self.end_headers()
  if self.command=='GET':self.wfile.write((root/'404.html').read_bytes())
assert root.is_dir() and not any(p.is_symlink() for p in root.rglob('*'))
server=hs.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Static,directory=str(root)))
threading.Thread(target=server.serve_forever,daemon=True).start()
port=server.server_port
def read(path,expected=200):
 t=time.monotonic()
 c=http.client.HTTPConnection('127.0.0.1',port,timeout=2)
 try:
  c.request('GET',path);r=c.getresponse();b=r.read()
  assert r.status==expected and b and not r.getheader('Set-Cookie'),(path,r.status)
  if expected==200:assert b==(root/path[1:]/'index.html' if path.endswith('/') else root/path[1:]).read_bytes()
  elapsed=1000*(time.monotonic()-t)
  assert elapsed<2000
  return elapsed
 finally:c.close()
try:
 for p in ['.env','api/site-mode','api/auth/me','api/treatments','api/appointments','api/orders','api/payments','api/operations/health','admin','account','book-appointment','login','catalogue/public.json','privacy-policy','terms-and-conditions','shipping-policy','refund-return-policy','appointment-cancellation-policy']:read('/'+p,404)
 print('18 excluded paths passed')
 if sys.argv[2]=='browser':
  subprocess.run(['node','static-site/browser.mjs',str(port),root.name],check=True)
 else:
  paths=['/','/contact/','/treatments/','/shop/','/diplomas/','/our-partners/','/acne-program/','/about-angura/','/website-information/','/favicon.ico']+['/'+str(p.relative_to(root)) for p in sorted((root/'assets').iterdir()) if p.suffix in ['.css','.js']]
  with cf.ThreadPoolExecutor(4) as pool:
   for rate,seconds in [(0.5,30),(1,60),(2,60),(3,60)]:
    times=[];start=time.monotonic()
    for i in range(int(rate*seconds)):
     due=start+i/rate;time.sleep(max(0,due-time.monotonic()))
     assert sum(not f.done() for f in times)<4 and time.monotonic()-due<0.5
     times.append(pool.submit(read,paths[i%len(paths)]))
    ms=sorted(f.result() for f in times);p95=ms[math.ceil(len(ms)*.95)-1]
    print(rate,len(ms),'p95/max ms',round(p95,2),round(ms[-1],2),flush=True)
    assert p95<750
finally:server.shutdown();server.server_close()
