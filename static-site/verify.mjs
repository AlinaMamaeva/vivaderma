import assert from 'node:assert/strict'
import {readFile,readdir,lstat} from 'node:fs/promises'
import {publicFiles} from '../scripts/package-release.mjs'
const root=process.argv[2]||'site'
const paths=await readdir(root,{recursive:true})
for(const p of paths){
 const stat=await lstat(root+'/'+p)
 assert(!stat.isSymbolicLink())
 if(stat.isDirectory())continue
 assert(stat.isFile())
 if(publicFiles.includes(p)){
   assert((await readFile(root+'/'+p)).equals(await readFile('public/'+p)))
   continue
 }
 assert(/^(robots\.txt|sitemap\.xml|viva-derma\.jpg|404\.html|sms-opt-in\/(index\.html|proof\.css)|((about|about-angura|acne-program|contact|our-partners|treatments|shop(\/[a-z0-9-]+)?|website-information|diplomas|cart|checkout|privacy-policy|terms-and-conditions)\/)?index\.html|media\/[0-9a-f]{64}\.webp|assets\/[\w.-]+-[\w-]{8}\.(js|css|png|jpe?g|webp|svg|woff2?))$/.test(p))
 if(/\.(js|css|html|xml|txt)$/.test(p)){
  const s=await readFile(root+'/'+p,'utf8')
  assert(!/postgres(ql)?:\/\/|BEGIN .*PRIVATE KEY|DATABASE_URL|ADMIN_MFA_KEY|OPERATIONS_TOKEN|sk_(live|test)_|Draft for Angura|PolicyDrafts-|Fictional cleanser|\/api\/(auth|admin|account|checkout|payments|appointments|operations|site-mode)|sourceMappingURL=/.test(s))
 }
}
assert(publicFiles.every(p=>paths.includes(p)))
console.log('Site inventory and public asset checks passed')
