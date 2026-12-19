const {defineConfig}=require('@playwright/test');
const baseURL='http://127.0.0.1:4199';
module.exports=defineConfig({
  testDir:'./e2e',workers:1,
  use:{baseURL,channel:process.env.PW_CHANNEL||'chrome'},
  projects:[{name:'desktop'},{name:'mobile',use:{viewport:{width:375,height:812},isMobile:true,hasTouch:true}}],
  webServer:{command:'node e2e/server.js',url:baseURL}
});
