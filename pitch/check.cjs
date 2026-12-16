// Exercise the actual portable page script without a DOM or browser dependency.
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const assert=require('node:assert/strict');
const html=readFileSync(path.join(__dirname,'../public/pitch.html'),'utf8');
const elements=new Map();
class Control {
  constructor(){this.value='';this.options=[];this.selectedIndex=0;this.hidden=false;}
  add(option){this.options.push(option)}
  setAttribute(key,value){this[key]=value}
}
const document={getElementById(id){
  assert(html.includes('id="'+id+'"'));
  if(!elements.has(id))elements.set(id,new Control());
  return elements.get(id);
},createElement(){return {click(){}}}};
const saved=new Map();
const blobs=[];
const sandbox={document, Option:class {constructor(label,value){this.value=value}},Blob,
  localStorage:{getItem:k=>saved.get(k)||null,setItem:(k,v)=>saved.set(k,v)},
  URL:{createObjectURL:b=>{blobs.push(b);return 'blob:test'},revokeObjectURL(){}},setTimeout(){}};
vm.createContext(sandbox);
vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],sandbox);
const get=id=>document.getElementById(id);
async function check(){
  for(const option of get('condition').options){
    get('condition').value=option.value;get('condition').onchange();
    for(let i=0;i<4;i++){
      get('channel').selectedIndex=i;get('channel').onchange();
      const pts=get('trace').points.split(' ');
      assert.equal(pts.length,32);
      assert(pts.every(p=>p.split(',').every(n=>Number.isFinite(Number(n)))));
    }
  }
  get('condition').value='SENSOR_FAULT';get('condition').onchange();
  assert.equal(get('missed').textContent,40);
  get('note').value='Check measurement';get('status').value='Reviewed';get('save').onclick();
  get('note').value='';get('condition').onchange();assert.equal(get('note').value,'Check measurement');
  get('download').onclick();assert((await blobs.pop().text()).includes('Check measurement'));
  async function importText(csv){
    get('csv').files=[{name:'bench.csv',size:csv.length,text:async()=>csv}];await get('csv').onchange();
  }
  await importText(readFileSync(path.join(__dirname,'example-bench.csv'),'utf8'));
  assert.equal(get('bench').hidden,false);assert.match(get('benchStats').textContent,/5 readings/);
  get('benchNote').value='Reviewed locally';get('benchExport').onclick();
  assert((await blobs.pop().text()).includes('Reviewed locally'));
  for(const csv of ['x,y\n0,2\n1,3','seconds,value\n0,2\n0,3','seconds,value\n0,2\n1,','seconds,value\n0,2\n1,NaN']){
    await importText(csv);assert.equal(get('bench').hidden,true);assert(get('csvStatus').textContent);
  }
  console.log('Passed 40 channel/condition checks, confusion counts, save/load, report content, CSV import and rejected inputs.');
}
check().catch(error=>{console.error(error);process.exitCode=1});
