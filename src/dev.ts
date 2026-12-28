import { serve } from './server'
const app = serve(43893)
console.log('http://127.0.0.1:' + app.port)
