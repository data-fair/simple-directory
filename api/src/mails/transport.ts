import { promisify } from 'node:util'
import nodemailer, { type SendMailOptions, type Transporter } from 'nodemailer'
import config from '#config'
import log from '@data-fair/lib-node/log.js'

class MailsTransport {
  private transport: Transporter | undefined
  private sendMailAsync: ((opts: SendMailOptions) => Promise<unknown>) | undefined

  get sendMail () {
    if (!this.sendMailAsync) throw new Error('mails transport was not initialized')
    return this.sendMailAsync
  }

  async start () {
    this.transport = nodemailer.createTransport(config.mails.transport)
    this.sendMailAsync = promisify(this.transport.sendMail).bind(this.transport)
    // we check the connection but in a none blocking way, most of SD services can work even
    // if the mails service is down
    const verifyAsync = promisify(this.transport.verify).bind(this.transport)
    try {
      await verifyAsync()
    } catch (err) {
      log.error('failed to verify the mail transport', { code: 'mails-transport-verify', err })
    }
  }

  // connects to the SMTP server, for the health checks
  async verify () {
    if (!this.transport) throw new Error('mails transport was not initialized')
    await promisify(this.transport.verify).bind(this.transport)()
  }

  async stop () {
    if (this.transport) this.transport.close()
  }
}

const mailsTransport = new MailsTransport()
export default mailsTransport
