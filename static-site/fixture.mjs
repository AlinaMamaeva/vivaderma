import {compile} from './compile.mjs'
import {mkdtemp,mkdir, readFile, writeFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import sharp from 'sharp'
const root=await mkdtemp('/tmp/vd-example-')
await mkdir(root+'/media',{recursive:true})
const data=JSON.parse(await readFile('catalogue/public.json'))
const category={id:randomUUID(),name:'Sample'}
data.treatments[0].image='example.png'
data.products=Array.from({length:15},(_,i)=>({id:randomUUID(),category,displayOrder:i,name:'Fictional cleanser '+(i+1),slug:'fictional-cleanser-'+(i+1),priceCents:1295+i,comparisonCents:null,brand:'Example',featured:i===0,inStock:true,summary:'Example',description:'Sample',ingredients:'',usage:'',precautions:'',size:'30 ml',createdAt:new Date().toISOString(),images:['example.png'],status:'ACTIVE'}))
async function run(d,dir){await writeFile(root+'/public.json',JSON.stringify(d));await compile(root,dir)}
await writeFile(root+'/media/example.png','invalid')
await assert.rejects(run(data,root+'/invalid'))
await sharp({create:{width:80,height:100,channels:3,background:'#938377'}}).png().toFile(root+'/media/example.png')
for(const changes of [{status:'DRAFT'},{priceCents:1.25},{priceCents:-1},{notes:'private'},{images:['../example.png']},{slug:data.products[1].slug}]){
 const d=structuredClone(data); Object.assign(d.products[0],changes);await assert.rejects(run(d,root+'/invalid'))
}
await run(data,root+'/bundle')
console.log('7 compiler rejection checks passed')
console.log(root)
