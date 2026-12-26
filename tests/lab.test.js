'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { LabClient, projectLabResult } = require('../src/lab');
const { CookieJar } = require('../src/cookies');
const { buildRequest } = require('../mcp/src/tools');
const { buildArgv } = require('../src/server');

function fixture(responses) {
  const calls = [];
  const jar = new CookieJar();
  const client = new LabClient(jar, {
    http: { request: async () => ({ ok: true, url: 'https://lemdsys.cuc.edu.cn/Customer/MasterPage/UserCenterPage.html', text: async () => 'ok' }) },
    withPage: async (url, cookies, task) => {
      assert.equal(url, 'https://lemdsys.cuc.edu.cn/model/labopen/lablist.html');
      const post = opt => { calls.push(opt.f); assert.equal(opt.c,'LabOpen'); opt.success(responses[opt.f]); };
      const context = { location: { origin: 'https://lemdsys.cuc.edu.cn', pathname:'/model/labopen/lablist.html' }, document:{readyState:'complete'},
        window:{lang:'',jQuery:{$Post:post}}, JsonJiaMi:x=>x, setTimeout, clearTimeout };
      return task({send: async (_, {expression}) => {
        const value = await vm.runInNewContext(expression, context);
        return {result:{value:JSON.parse(JSON.stringify(value))}};
      }});
    }
  });
  return {client,calls};
}
const date = '2026-12-28';
const day = {date:'2026/12/28 0:00:00',state:'99',preCount:'1',pk:[]};
const sample = {
  time:[
    {startHour:'8:00',endHour:'8:50',state:'1',zw:[0],yyinfo:[{yyzw:2,yyuser:'private-person'}]},
    {startHour:'9:00',endHour:'9:50',state:'1',zw:[1],yyinfo:[]},
    {startHour:'10:10',endHour:'11:00',state:'2',pkcount:'2',data:[{JSXM:'private-teacher'}]},
    {startHour:'11:10',endHour:'12:00',state:'0'},
    {startHour:'13:00',endHour:'14:00',state:'1',zw:[0],yyinfo:[{yyzw:0}]},
    {startHour:'14:00',endHour:'15:00',state:'1',zw:[0]}
  ],
  zw:[{id:1,mc:'1'},{id:2,mc:'2'}],sfqypkyy:1,userno:'private-user',GUID:'private-guid'
};
test('实验室列表仅返回公开字段，忽略联系人和图片', async () => {
  const {client,calls}=fixture({GetLabList:{code:'0',count:'1',data:[{SYSBH:'42',SYSMC:'苹果实验室',houseno:'50号楼210',SSBMMC:'电视学院',ISOPEN:'1',LXDH:'private-phone',GZRY:'private-person',SYSZP:'private-picture'}]}});
  const data=await client.list({search:'苹果',size:10});
  assert.deepEqual(calls,['GetLabList']);assert.equal(data.total,1);assert.equal(data.labs[0].id,'42');
  assert.equal(data.labs[0].openEnabled,true);assert.doesNotMatch(JSON.stringify(data),/private-/);
});
test('月历规范化日期，去掉相邻月份与个人/课程明细',async()=>{
  const {client,calls}=fixture({GetLabOpenMonth:[day,{date:'2026/12/27 0:00:00',state:'0',pk:[{teacher:'private-teacher'}],preCount:'0'},{date:'2027/1/1 0:00:00',state:'0'}]});
  const data=await client.calendar('42','2026-12');assert.deepEqual(calls,['GetLabOpenMonth']);
  assert.deepEqual(data.days.map(x=>[x.date,x.status]),[[date,'open'],['2026-12-27','closed']]);
  assert.doesNotMatch(JSON.stringify(data),/private-/);
});
test('时段聚合可约座位；不输出预约人、账号、提交GUID；未知不假定为可约',async()=>{
  const {client,calls}=fixture({GetLabOpenMonth:[day],GetLabOpenTime:sample});
  const data=await client.slots('42',date);
  assert.deepEqual(calls,['GetLabOpenMonth','GetLabOpenTime']);
  assert.equal(data.capacity,2);assert.deepEqual(data.slots.map(x=>x.availableSeats),[1,1,0,0,0,null]);
  assert.deepEqual(data.slots.map(x=>x.status),['open','open','course','unavailable','full','unknown']);
  assert.doesNotMatch(JSON.stringify(data),/private-|GUID|userno|yyuser|yyinfo|JSXM/);
});
test('未开放、登录或安全准入未满足时不读取预约提交页',async()=>{
  for(const [state,status] of [['0','closed'],['1','expired'],['2','restricted'],['3','login_required'],['4','safety_required'],['10','full'],['12','unknown']]){
    const {client,calls}=fixture({GetLabOpenMonth:[{...day,state}]});
    const data=await client.slots('42',date);
    assert.deepEqual(calls,['GetLabOpenMonth']);assert.equal(data.status,status);assert.deepEqual(data.slots,[]);
  }
});
test('拒绝无效参数和非只读操作',async()=>{
  const {client,calls}=fixture({});
  await assert.rejects(client.list({search:"' OR 1=1"}));await assert.rejects(client.slots('invalid',date));
  await assert.rejects(client.calendar('42','2026-13'));await assert.rejects(client.slots('42','2026-02-30'));
  assert.deepEqual(calls,[]);assert.throws(()=>projectLabResult('SubmitLabOpen',{}));
});
test('MCP/HTTP 三个只读动作路由一致',()=>{
  assert.equal(buildRequest('cuc_lab',{action:'list',search:'苹果'}).path,'/lab/list');
  const r=buildRequest('cuc_lab',{action:'slots',id:'42',date});assert.equal(r.path,'/lab/slots');assert.deepEqual(r.query,{id:'42',date});
  assert.throws(()=>buildRequest('cuc_lab',{action:'submit',id:'42'}));
  assert.deepEqual(buildArgv(new URL('http://localhost/lab/slots?id=42&date='+date)),['lab','slots','--id','42','--date',date,'--json']);
});
