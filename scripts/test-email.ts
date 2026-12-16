import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config({ path: '.env' });
import nodemailer from 'nodemailer';
import { Resend } from 'resend';

const targetEmail = process.argv[2] || process.env.GMAIL_USER || 'test@example.com';

console.log('--- Black Diamond Braids Email Diagnostic ---');
console.log(`Target Recipient: ${targetEmail}`);
console.log(`GMAIL_USER: ${process.env.GMAIL_USER ? process.env.GMAIL_USER : '(not set)'}`);
console.log(`GMAIL_APP_PASSWORD: ${process.env.GMAIL_APP_PASSWORD ? '••••••••••••••••' : '(not set)'}`);
console.log(`RESEND_API_KEY: ${process.env.RESEND_API_KEY ? '••••••••••••••••' : '(not set)'}`);

async function runTest() {
  if (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) {
    console.log('\n[1/2] Testing Gmail SMTP connection...');
    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD,
      },
    });

    try {
      await transporter.verify();
      console.log('✅ Gmail SMTP authentication SUCCESSFUL!');
    } catch (err: any) {
      console.error('❌ Gmail SMTP authentication FAILED:');
      console.error(err.message || err);
      console.log('\n💡 Tip: Gmail requires a 16-character Google App Password (not your normal Google account password).');
      console.log('   Generate one at: https://myaccount.google.com/apppasswords');
      return;
    }

    console.log('\n[2/2] Sending sample booking confirmation email...');
    const sampleHtml = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e0e0e0; border-radius: 12px;">
        <div style="text-align: center; margin-bottom: 24px;">
          <h1 style="color: #ff0090; margin: 0; font-size: 28px; letter-spacing: -0.5px;">Black Diamond Braids</h1>
          <p style="color: #666; margin: 4px 0 0 0; font-size: 14px;">Atlanta's Premier Braiding Studio</p>
        </div>

        <p>Hi <strong>Test Client</strong>,</p>
        <p>This is a <strong>test booking confirmation email</strong> to verify your email setup.</p>

        <div style="background: #fafafa; padding: 18px; border-radius: 10px; margin: 20px 0; border-left: 4px solid #ff0090;">
          <p style="margin: 6px 0;"><strong>📌 Service:</strong> Small/Medium Knotless Braids</p>
          <p style="margin: 6px 0;"><strong>📅 Date & Time:</strong> Wednesday, August 19, 2026 at 10:00 AM (ET)</p>
          <p style="margin: 6px 0;"><strong>📏 Hair Length:</strong> Waist Length</p>
          <p style="margin: 6px 0;"><strong>🎨 Hair Color:</strong> 1B – Natural Black</p>
          <p style="margin: 6px 0;"><strong>✨ Add-on:</strong> Boho Curls (+$20.00)</p>
          <p style="margin: 6px 0;"><strong>📍 Location:</strong> 123 Example St, Marietta, GA 30067</p>
          <hr style="border: 0; border-top: 1px solid #e5e5e5; margin: 12px 0;" />
          <p style="margin: 6px 0; color: #444;"><strong>💰 Total Service Price:</strong> $270.00</p>
          <p style="margin: 6px 0; color: #444;"><strong>💳 Deposit Paid:</strong> $31.20 ($30 booking deposit + $1.20 card processing fee)</p>
          <p style="margin: 8px 0 2px 0; font-size: 16px; color: #111;">
            <strong>💵 Remaining Balance Due at Appointment:</strong> 
            <span style="color: #ff0090; font-weight: bold; font-size: 18px;">$240.00</span>
          </p>
          <p style="margin: 2px 0 0 0; font-size: 12px; color: #777;">Payable at your service via <strong>Zelle, cash, or Cash App</strong></p>
        </div>

        <p>✅ Everything is working properly!</p>
      </div>
    `;

    try {
      const info = await transporter.sendMail({
        from: `"Black Diamond Braids" <${process.env.GMAIL_USER}>`,
        to: targetEmail,
        subject: '🧪 Test Booking Confirmation – Black Diamond Braids',
        html: sampleHtml,
      });
      console.log(`✅ Email sent successfully! MessageId: ${info.messageId}`);
    } catch (err: any) {
      console.error('❌ Failed to send email:', err.message || err);
    }
  } else if (process.env.RESEND_API_KEY) {
    console.log('\nTesting Resend API...');
    const resend = new Resend(process.env.RESEND_API_KEY);
    try {
      const result = await resend.emails.send({
        from: 'onboarding@resend.dev',
        to: targetEmail,
        subject: '🧪 Test Booking Confirmation – Black Diamond Braids',
        html: '<p>Test email via Resend.</p>',
      });
      console.log('✅ Sent via Resend:', result);
    } catch (err: any) {
      console.error('❌ Resend send failed:', err.message || err);
    }
  } else {
    console.log('\n❌ Neither GMAIL_USER + GMAIL_APP_PASSWORD nor RESEND_API_KEY is configured in your environment.');
    console.log('\nTo configure Gmail SMTP:');
    console.log('1. Set GMAIL_USER=your-email@gmail.com');
    console.log('2. Generate a 16-character App Password at: https://myaccount.google.com/apppasswords');
    console.log('3. Set GMAIL_APP_PASSWORD=your16charpassword');
  }
}

runTest();
