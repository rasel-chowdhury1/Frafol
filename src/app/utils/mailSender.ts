
import nodemailer from 'nodemailer';
import config from '../config';


const isProduction = process.env.NODE_ENV === 'production';

// console.log(" isProduction:", isProduction);
// console.log(" config.smtp.host:", config.smtp.host);
// console.log(" config.smtp.user:", config.smtp.user);
// console.log(" config.smtp.pass:", config.smtp.pass);

const transporter = nodemailer.createTransport({
  host: config.smtp.host, // sending SMTP server
  port: isProduction ? 587 : 2525,             // SSL port
  secure: false,  
  requireTLS: true,         // true for port 587
  auth: {
    user: config.smtp.user,        // webmail email
    pass: config.smtp.pass   // SMTP/webmail password
  },
});

transporter.verify((err, success) => {
  if (err) {
    console.error('SMTP connection failed', err);
  } else {
    console.log('SMTP is ready to send mail');
  }
});  


export const sendEmail = async (
  to: string,
  subject: string,
  html: string,
  headers?: Record<string, string>,
  attachments?: { filename: string; content: Buffer; contentType?: string }[],
) => {



  try {
     console.log('mail send started =>>>>>>>>> ');
    await transporter.sendMail({
      from: `"${config.smtp.fromName}" <${config.smtp.fromEmail}>`, // sender address
      to, // list of receivers
      subject,
      html, // html body
      attachments, // optional file attachments (e.g. PDF invoice)
      headers: {
        'X-PM-Message-Stream': 'outbound',
      },
    });

    console.log('mail sended successfully =>>>>>>>> ');
    
  } catch (error) {
    console.log('send mail error:', error);
    
  }
  console.log('mail sended stopped');
};


