const fs = require('fs');
const key = fs.readFileSync('./firebase-admin-service-key.json', 'utf8');
const base64 = Buffer.from(key).toString('base64');
console.log(base64);

//to see convert key and copy the key, set in to "FB_SERVICE_KEY =" in server terminal write "node keyConvert.js"