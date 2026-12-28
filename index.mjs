import { serve } from './src/server.ts'
let app
export default {
  id: 'magpie-jiang-le-me',
  async server(_, options = {}) {
    if (app) return {}
    const port = Number(options?.port ?? 43892)
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid service port')
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        app = serve(port)
        break
      } catch (e) {
        if (e?.code !== 'EADDRINUSE' || attempt === 19) throw e
        await Bun.sleep(200)
      }
    }
    return {}
  },
}
