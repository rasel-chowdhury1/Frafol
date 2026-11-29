import { emitNotification } from "../../socketIo";
import { getAdminData } from "../DB/adminStrore";
import { sendEmail } from "./mailSender";
import { EmailUnsubscribeService } from "../modules/emailUnsubscribe/emailUnsubscribe.service";
import { generateFrafolChoiceInvoicePdf } from "./invoicePdfGenerator";
import moment from "moment-timezone";
import config from "../config";
import { formatWorkshopTime } from "./workshopTime";

interface BookingNotificationEmailParams {
  sentTo: string;       // user email
  subject: string;      // email subject
  userName: string;     // sender name (service provider)
  messageText: string;  // main text
}

interface OtpSendEmailParams {
  sentTo: string;
  subject: string;
  name: string;
  otp: string | number;
  expiredAt: string;
}

interface WelcomeEmailParams {
  sentTo: string;
  subject: string;
  name: string;
  userType: "client" | "professional" | "professional_verified";
}

interface FrafolChoiceEmailParams {
  sentTo: string;
  name: string;
  // order / invoice fields
  orderId?: string;
  planName?: string;
  planDays?: number;
  amount?: number;
  vatAmount?: number;
  currency?: string;
  purchaseDate?: string;
  expiryDate?: string;
  // invoice billing / payment fields
  transactionId?: string;
  paymentMethod?: string;
  companyName?: string;
  ICO?: string;
  DIC?: string;
  IC_DPH?: string;
  streetAddress?: string;
  town?: string;
  country?: string;
}

interface SendEmailNotificationParams {
  userId: string;
  email: string;
  name?: string;
  notificationText?: string;
  orderId?: string;
  planName?: string;
  planDays?: number;
  amount?: number;
  vatAmount?: number;
  currency?: string;
  purchaseDate?: string;
  expiryDate?: string;
  transactionId?: string;
  paymentMethod?: string;
  companyName?: string;
  ICO?: string;
  DIC?: string;
  IC_DPH?: string;
  streetAddress?: string;
  town?: string;
  country?: string;
}

const logoUrl = 'https://res.cloudinary.com/dns84qf2p/image/upload/v1768557807/frafolLogo_vftuvh.png'; // Use Frafol domain
const primaryColor = '#AD2B08';
const supportEmail = 'cvak@frafol.sk';

const clientUrl = process.env.FRONT_URL || "http://76.13.133.178:3000";

// Slovak display labels for the serviceType enum ("photography" | "videography" | "both")
const serviceTypeLabels: Record<string, string> = {
  photography: 'Fotenie',
  videography: 'Natáčanie',
  both: 'Fotenie a Natáčanie',
};
const getServiceTypeLabel = (serviceType?: string) =>
  (serviceType && serviceTypeLabels[serviceType]) || serviceType || '';



const emailFooter = () => `
  <div style="background-color: #f5f5f5; padding: 16px 24px; border-top: 1px solid #e0e0e0;">
    <p style="margin: 0 0 8px 0; text-align: center; font-size: 12px; color: #777;">&copy; ${new Date().getFullYear()} Frafol. Všetky práva vyhradené.</p>
    <p style="margin: 0; font-size: 11px; color: #999; line-height: 1.6;">
      Spracúvanie osobných údajov: Radi by sme Vás informovali, že spracúvame Vaše osobné údaje v súlade s Nariadením Európskeho parlamentu a Rady (EÚ) č. 2016/679 a v súlade s príslušnými slovenskými právnymi predpismi, najmä zákonom č. 18/2018 Z. z. Bližšie informácie nájdete na našej webovej stránke: <a href="${clientUrl}/data-protection" style="color: #999; text-decoration: underline;">GDPR</a>. V prípade ak máte akékoľvek otázky, neváhajte nás kontaktovať na adrese: <a href="mailto:gdpr@frafol.sk" style="color: #999; text-decoration: none;">gdpr@frafol.sk</a>.
    </p>
  </div>`;

const supportEmailSection = () => `
        <p style="margin-top: 24px; font-size: 14px;">
          Ak potrebujete pomoc, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">
            ${supportEmail}
          </a>.
        </p>
        `;

const regardsSection = () => `
        <p style="margin-top: 32px;">
          S pozdravom<br />
          Frafol
        </p>
`

const policiesSection = () => `
      <hr style="border: none; border-top: 1px solid #e0e0e0; margin: 32px 0;" />

      <p style="font-size: 14px; color: #555;">
        Prečítajte si naše dokumenty:
      </p>

      <ul style="font-size: 14px; color: #555; padding-left: 20px;">
        <li>
          <a href="${clientUrl}/terms-of-service-marketplace" style="color: ${primaryColor}; text-decoration: none;">
            Všeobecné obchodné podmienky Online trh
          </a>
        </li>
        <li>
          <a href="${clientUrl}/terms-of-service" style="color: ${primaryColor}; text-decoration: none;">
            Všeobecné obchodné podmienky Zmluvné vzťahy
          </a>
        </li>
        <li>
          <a href="${clientUrl}/data-protection" style="color: ${primaryColor}; text-decoration: none;">
            GDPR
          </a>
        </li>
      </ul>`;

// Notification-style emails (new message / comment / reply) are the only
// ones that should carry an unsubscribe option — transactional emails
// (OTP, password reset, payment confirmations, etc.) never get one.
//
// NOTE: we intentionally do NOT send our own List-Unsubscribe /
// List-Unsubscribe-Post headers here. Brevo's SMTP relay injects its own
// List-Unsubscribe header on every email it sends (transactional and
// notification alike) regardless of what headers the app provides, and a
// click on Gmail's one-click button is handled entirely on Brevo's side —
// it blocklists the contact for ALL transactional sends on this account,
// not just this one. Our own header therefore had no effect on Gmail's
// button and only risked producing a duplicate/conflicting header, so it
// was removed. The in-app opt-out below (link -> our own
// /api/v1/email/unsubscribe endpoint -> User.emailNotificationsEnabled)
// is the real, working per-user control for these two notification emails
// and is unaffected by Brevo's own unsubscribe/blocklist behavior.
const notificationUnsubscribeFooter = (receiverId: string) => {
  const unsubscribeUrl = EmailUnsubscribeService.getUnsubscribeUrl(receiverId);
  return `
    <p style="margin: 16px 0 0; font-size: 11px; color: #999; text-align: center;">
      You're receiving this because someone interacted with your content on Frafol.
      <a href="${unsubscribeUrl}" style="color: #999; text-decoration: underline;">Unsubscribe</a> from these notification emails.
    </p>`;
};

// =========== Tnaslation done ======================

const otpSendEmail = async ({
  sentTo,
  subject,
  name,
  otp,
  expiredAt,
}: OtpSendEmailParams): Promise<void> => {
  // Validity comes from config.otp_expire_time (minutes), default 2
  const otpMinutes = parseInt(config.otp_expire_time as string) || 2;
  const minuteWord = otpMinutes === 1 ? 'minútu' : otpMinutes >= 2 && otpMinutes <= 4 ? 'minúty' : 'minút';
  const otpValidityText = `${otpMinutes} ${minuteWord}`;

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Jednorazový overovací kód
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň <strong>${name}</strong>,</p>

        <p>
          na dokončenie overenia použite nasledujúci jednorazový kód. Tento kód je platný len obmedzený čas.
        </p>

        <div style="
          background-color: #f4f6fb;
          border: 1px dashed ${primaryColor};
          padding: 20px;
          text-align: center;
          border-radius: 6px;
          margin: 24px 0;
        ">
          <p style="margin: 0; font-size: 14px; color: #555;">Váš overovací kód</p>
          <p style="margin: 8px 0 0; font-size: 28px; font-weight: bold; color: ${primaryColor}; letter-spacing: 4px;">
            ${otp}
          </p>
        </div>

        <p style="font-size: 14px; color: #666;">
          Poznámka: Tento kód je platný <strong>${otpValidityText}</strong>.
        </p>


        ${policiesSection()}

        ${supportEmailSection()}

        ${regardsSection()}

      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, subject, emailBody);
};


export const welcomeEmail = async ({
  sentTo,
  subject,
  name,
  userType,
}: WelcomeEmailParams): Promise<void> => {
  const howItWorksLink = userType === "client"
    ? `${clientUrl}/how-ordering-works`
    : `${clientUrl}/how-it-works`;

  const dynamicSection =
    userType === "professional"
      ? `
      <p style="margin: 0 0 12px 0; line-height: 1.5;">
        Váš účet bol úspešne vytvorený. Náš tím momentálne kontroluje váš profil.
      </p>
      <div style="
        background-color: #fff8e1;
        border-left: 4px solid #f5a623;
        padding: 14px 18px;
        border-radius: 4px;
        margin: 20px 0;
        font-size: 14px;
        color: #555;
      ">
        <strong>Prebieha overovanie profilu</strong><br/>
        Váš profil práve overuje náš tím. Po dokončení overenia vám pošleme potvrdzovací e-mail.
      </div>`
      : `
      <p style="margin: 0 0 12px 0; line-height: 1.5;">
        ${userType === "professional_verified"
          ? "Váš profil bol úspešne overený. Klienti Vás teraz môžu nájsť a objednať si Vaše služby."
          : "Váš účet bol úspešne vytvorený. Tešíme sa, že ste sa k nám pripojili."}
      </p>
      <p style="margin: 0 0 12px 0; line-height: 1.5;">
        Na začiatok si pozrite, ako naša platforma funguje: 
      </p>
      <p style="margin: 12px 0; line-height: 1.5;">
        <a href="${howItWorksLink}" style="
          display: inline-block;
          padding: 12px 20px;
          background-color: ${primaryColor};
          color: #ffffff;
          text-decoration: none;
          border-radius: 6px;
          font-size: 14px;
        ">
          Ako to funguje
        </a>
      </p>`;

  const emailBody = `
  <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">

    <!-- Header -->
    <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
      <img src="${logoUrl}" alt="FRAFOL PROFILE PICTURE" style="max-width: 150px; margin-bottom: 12px;" />
      <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
        Vitajte vo Frafole 🎉
      </h1>
    </div>

    <div style="padding: 24px; color: #333; line-height: 1.5;">
      <p style="margin: 0 0 12px 0; line-height: 1.5;">
        Dobrý deň <strong>${name}</strong>,
      </p>

      <p style="margin: 0 0 12px 0; line-height: 1.5;">
        Vitajte vo <strong>Frafole!</strong>
      </p>

      ${dynamicSection}

      ${policiesSection()}

      ${supportEmailSection()}

      ${regardsSection()}
    </div>

    ${emailFooter()}
  </div>
  `;

  await sendEmail(sentTo, subject, emailBody);
};


const profileVerifiedEmail = async ({
  sentTo,
  subject,
  name,
}: {
  sentTo: string;
  subject: string;
  name: string;
}): Promise<void> => {

  const profileSettingsUrl = `${clientUrl}/dashboard/professional/profile-settings?tab=portfolio`;

  const emailBody = `
    <div style="
      font-family: Arial, sans-serif;
      max-width: 600px;
      margin: 0 auto;
      border: 1px solid #e0e0e0;
      border-radius: 8px;
      overflow: hidden;
      background-color: #ffffff;
    ">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; margin-bottom: 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Profil overený ✅
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${name}</strong>,</p><br/>

        <p>
          máme pre vás dobrú správu! Náš tím úspešne overil váš profesionálny profil na Frafole.
        </p>

        <div style="
          background-color: #fdf0ec;
          border: 1px solid ${primaryColor};
          padding: 20px;
          border-radius: 6px;
          margin: 24px 0;
          text-align: center;
        ">
          <p style="margin: 0; font-size: 16px; font-weight: bold; color: ${primaryColor};">
            Váš účet je teraz aktívny
          </p>
          <p style="margin: 8px 0 0; font-size: 14px; color: #555;">
            Teraz môžete dokončiť svoj profil a začať prijímať objednávky.
          </p>
        </div>

        <p style="font-size: 14px; color: #555;">
          <strong>Ďalší krok:</strong> Nahrajte svoje portfólio, aby si klienti mohli pozrieť vašu prácu a kontaktovať vás.
        </p>

        <!-- CTA Button -->
        <div style="text-align: center; margin: 28px 0;">
          <a href="${profileSettingsUrl}" style="
            display: inline-block;
            padding: 14px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Nahrať portfólio
          </a>
        </div>

        <p style="font-size: 14px; color: #666;">
          Kompletný profil s ukážkami Vašej práce a podrobnými informáciami Vám pomôže získať viac rezervácií.
        </p>

        ${supportEmailSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}

    </div>
  `;

  await sendEmail(sentTo, subject, emailBody);
};




 const sendBookingNotificationEmail = async ({
  sentTo,
  subject,
  userName,
  messageText,
}: BookingNotificationEmailParams): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Nová žiadosť o foto/video objednávku
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň <strong>${userName}</strong>,</p>

        <p>Váš príspevok vo fóre <strong>FRAFOL</strong> nebol schválený na zverejnenie.</p>

        <div style="
          background-color: #fdf0ec;
          border: 1px dashed ${primaryColor};
          padding: 20px;
          text-align: center;
          border-radius: 6px;
          margin: 24px 0;
        ">
          <p style="margin: 10px 0 0; font-size: 15px; color: #333333; line-height: 1.6;">
            ${messageText}
          </p>
        </div>

        <p style="margin-top: 24px; font-size: 14px;">
          Ak máte otázky alebo si myslíte, že došlo k omylu, kontaktujte nás na adrese
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">
            ${supportEmail}
          </a>.
        </p>

        ${policiesSection()}
        ${supportEmailSection()}


        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, subject, emailBody);
};

const sendBookingDeclineEmail = async ({
  sentTo,
  subject,
  userName,
  messageText,
}: BookingNotificationEmailParams): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Žiadosť o foto/video objednávku bola odmietnutá
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${userName}</strong>,</p>

        <p>Je nám ľúto, ale Vaša žiadosť o fotenie alebo natáčanie na platforme <strong>FRAFOL</strong> bola odmietnutá. Podrobnosti nájdete nižšie.</p>

        <div style="
          background-color: #fdf0ec;
          border: 1px dashed ${primaryColor};
          padding: 20px;
          text-align: center;
          border-radius: 6px;
          margin: 24px 0;
        ">
          <p style="margin: 0; font-size: 14px; color: #555;">Decline Details</p>
          <p style="margin: 10px 0 0; font-size: 15px; color: #333333; line-height: 1.6;">
            ${messageText}
          </p>
        </div>

        <p style="font-size: 14px; color: #555;">
          Prihláste sa do svojho účtu FRAFOL, kde nájdete podrobnosti a môžete si vybrať iného fotografa alebo kameramana.
        </p>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Prejsť do môjho účtu
          </a>
        </div>

        <p style="margin-top: 24px; font-size: 14px;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">
            ${supportEmail}
          </a>.
        </p>

        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, subject, emailBody);
};



const frafolChoiceEmail = async ({
  sentTo,
  name,
  orderId,
  planName,
  planDays,
  amount,
  currency = 'EUR',
  purchaseDate,
  expiryDate,
}: FrafolChoiceEmailParams): Promise<void> => {
  const emailBody = `
  <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;background-color:#fff;">

    <!-- Header -->
    <div style="background-color:${primaryColor};text-align:center;padding:24px;">
      <img src="${logoUrl}" alt="Frafol Logo" style="max-width:150px;display:block;margin:0 auto 12px;" />
      <h1 style="color:#fff;margin:0;font-size:22px;">Služba Odporúča Frafol je aktívna! 🎉</h1>
    </div>

    <!-- Body -->
    <div style="padding:24px;color:#333;">
      <p>Dobrý deň,  <strong>${name}</strong>,</p>

      <p>Služba Odporúča <strong>Frafol </strong> bola úspešne aktivovaná. Váš profil bude viditeľnejší a zobrazí sa na prednostných pozíciách.</p>

      <!-- Benefits -->
      <div style="background-color:#fdf0ec;border:1px solid ${primaryColor};border-radius:6px;padding:16px;margin:20px 0;">
        <p style="margin:0 0 8px;font-weight:bold;color:${primaryColor};">Výhody Odporúča Frafol:</p>
        <ul style="margin:0;padding-left:18px;color:#333;font-size:14px;">
          <li>Zvýraznený profil pre lepšiu viditeľnosť</li>
          <li>Vyššia pozícia vo výsledkoch vyhľadávania</li>
          <li>Zvýraznenie na úvodnej stránke FRAFOL</li>
          <li>Označenie „Odporúča Frafol“ na Vašom profile</li>
          <li>Prednostné umiestnenie pred štandardnými profilmi</li>
        </ul>
      </div>

      <!-- Order Details -->
      <p style="font-weight:bold;margin-bottom:8px;">Detaily objednávky</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;color:#333;">
        ${orderId ? `<tr><td style="padding:6px 0;color:#777;">Číslo objednávky</td><td style="padding:6px 0;text-align:right;">${orderId}</td></tr>` : ''}
        ${planName ? `<tr><td style="padding:6px 0;color:#777;">Program</td><td style="padding:6px 0;text-align:right;">${planName}</td></tr>` : ''}
        ${planDays ? `<tr><td style="padding:6px 0;color:#777;">Trvanie</td><td style="padding:6px 0;text-align:right;">${planDays} dní</td></tr>` : ''}
        ${amount !== undefined ? `<tr><td style="padding:6px 0;color:#777;">Zaplatená suma</td><td style="padding:6px 0;text-align:right;font-weight:bold;">${amount} ${currency}</td></tr>` : ''}
        ${purchaseDate ? `<tr><td style="padding:6px 0;color:#777;">Dátum zakúpenia</td><td style="padding:6px 0;text-align:right;">${purchaseDate}</td></tr>` : ''}
        ${expiryDate ? `<tr><td style="padding:6px 0;color:#777;">Platné do</td><td style="padding:6px 0;text-align:right;color:${primaryColor};font-weight:bold;">${expiryDate}</td></tr>` : ''}
      </table>
      <hr style="border:none;border-top:1px solid #e0e0e0;margin:16px 0;" />

      <div style="text-align:center;margin:28px 0;">
        <a href="${clientUrl}/dashboard/professional/frafol-choice" style="display:inline-block;padding:12px 22px;background-color:${primaryColor};color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:bold;">Zobraziť a stiahnuť faktúru</a>
      </div>

      ${policiesSection()}

      <p style="margin-top:24px;font-size:14px;">
        Máte otázky? Kontaktujte nás na <a href="mailto:${supportEmail}" style="color:${primaryColor};text-decoration:none;">${supportEmail}</a>.
      </p>
      
      ${regardsSection()}
    </div>

    <!-- Footer -->
    <div style="background-color:#f5f5f5;text-align:center;padding:14px;font-size:12px;color:#777;">
      © ${new Date().getFullYear()} Frafol. Všetky práva vyhradené.
    </div>
  </div>
  `;

  // no PDF invoice attached: the invoice is available from the dashboard (button above)
  await sendEmail(sentTo, 'Odporúča Frafol – aktivácia a potvrdenie objednávky', emailBody);
};


const sendEmailAndNotification = (params: SendEmailNotificationParams) => {
  const {
    userId, email, name, notificationText, orderId, planName, planDays, amount, vatAmount,
    currency, purchaseDate, expiryDate, transactionId, paymentMethod, companyName,
    ICO, DIC, IC_DPH, streetAddress, town, country,
  } = params;

  const adminData = getAdminData();

  process.nextTick(() => {
    // 🔹 Send Email
    frafolChoiceEmail({
      sentTo: email,
      name: name || 'Používateľ',
      orderId,
      planName,
      planDays,
      amount,
      vatAmount,
      currency,
      purchaseDate,
      expiryDate,
      transactionId,
      paymentMethod,
      companyName,
      ICO,
      DIC,
      IC_DPH,
      streetAddress,
      town,
      country,
    }).catch((err) => console.error('❌ Frafol Choice email failed:', err));


    // 🔹 Emit Notification
    emitNotification({
      userId: ( adminData as any)._id as any,
      receiverId: userId as any, // send to same user
      userMsg: {
        image: '', // optional profile image
        text: notificationText || 'Služba Odporúča Frafol bola úspešne aktivovaná! 🚀',
      },
      type: "AdminNotice",
    }).catch((err) => console.error('❌ Notification failed:', err));

    console.log('✅ Email & notification queued:', "AdminNotice for frafol choice activation");
  });
};


interface SendFrafolEmailParams {
  to: string | string[];
  subject: string;
  message: string;
}

const sendFrafolEmail = ({
  to,
  subject,
  message,
}: SendFrafolEmailParams) => {
  const recipients = Array.isArray(to) ? to : [to];

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width:600px; margin:0 auto; border:1px solid #e0e0e0; border-radius:8px; overflow:hidden; background-color:#ffffff;">

      <!-- Header (Logo only) -->
      <div style="background-color:${primaryColor}; text-align:center; padding:24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width:150px; height:auto; display:block; margin:0 auto;"
        />
      </div>

      <!-- Body -->
      <div style="padding:24px; color:#333333;">
        <h2 style="margin-top:0; font-size:22px; color:#111111;">
          ${subject}
        </h2>

        <p style="font-size:15px; line-height:1.6;">
          ${message}
        </p>

        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}

    </div>
  `;

  // 🔹 Fire-and-forget (non-blocking)
  process.nextTick(() => {
    recipients.forEach((email) => {
      sendEmail(email, subject, emailBody).catch((err) => {
        console.error(`❌ Failed to send Frafol email to ${email}`, err);
      });
    });
  });
};

const profileDeclinedEmail = async ({
  sentTo,
  name,
  reason,
}: {
  sentTo: string;
  name: string;
  reason: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; margin-bottom: 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Aktualizácia overenia profilu</h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${name}</strong>,</p>

        <p>
          ďakujeme, že ste odoslali svoj profil tvorcu na <strong>Frafole</strong>.
          Po jeho kontrole vás, žiaľ, musíme informovať, že váš profil nebol schválený.
        </p>

        <div style="
          background-color: #fff3f3;
          border-left: 4px solid #e53935;
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          <strong>Dôvod zamietnutia:</strong><br/>
          ${reason}
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak si myslíte, že ide o chybu, alebo nám chcete poskytnúť ďalšie informácie, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>

        <p style="margin-top: 32px;">
          S pozdravom<br />
          <strong>Frafol</strong>
        </p>
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, 'Overenie profilu bolo zamietnuté', emailBody);
};

const passwordChangedEmail = async ({
  sentTo,
  name,
}: {
  sentTo: string;
  name: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; margin-bottom: 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Heslo bolo zmenené</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${name}</strong>,</p>
        <p>Heslo k Vášmu účtu bolo úspešne zmenené.</p>
        <div style="background-color: #fff8e1; border-left: 4px solid #f5a623; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          Ak ste túto zmenu nevykonali Vy, okamžite nás kontaktujte na adrese
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </div>
        ${policiesSection()}
        <p style="margin-top: 32px;">S pozdravom<br /><strong>Frafol</strong></p>
      </div>
      ${emailFooter()}
    </div>
  `;
  await sendEmail(sentTo, 'Vaše heslo bolo zmenené', emailBody);
};

const forgotPasswordEmail = async ({
  sentTo,
  name,
}: {
  sentTo: string;
  name: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; margin-bottom: 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Obnovenie hesla bolo úspešné</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${name}</strong>,</p>
        <p>Vaše heslo bolo úspešne obnovené. Teraz sa môžete prihlásiť pomocou nového hesla.</p>
        <div style="background-color: #fff8e1; border-left: 4px solid #f5a623; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          Ak ste o obnovenie hesla nepožiadali, okamžite nás kontaktujte na adrese
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </div>
        ${policiesSection()}
        <p style="margin-top: 32px;">S pozdravom<br /><strong>Frafol</strong></p>
      </div>
      ${emailFooter()}
    </div>
  `;
  await sendEmail(sentTo, 'Vaše heslo bolo obnovené', emailBody);
};

const bankDetailsChangedEmail = async ({
  sentTo,
  name,
}: {
  sentTo: string;
  name: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; margin-bottom: 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Bankové údaje boli aktualizované</h1>
      </div>
      <div style="padding: 24px; color: #333333;">

        <p>Dobrý deň, <strong>${name}</strong>,</p>

        <p>vaše bankové údaje na <strong>Frafole</strong> boli úspešne aktualizované.</p>

        <div style="background-color: #fff8e1; border-left: 4px solid #f5a623; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          Ak ste túto zmenu nevykonali vy, okamžite nás kontaktujte na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </div>

        ${regardsSection()}
      </div>
      ${emailFooter()}
    </div>
  `;
  await sendEmail(sentTo, 'Bankové údaje boli zmenené', emailBody);
};

const accountBlockedEmail = async ({
  sentTo,
  name,
  reason,
  isDeleted = false,
}: {
  sentTo: string;
  name: string;
  reason?: string;
  isDeleted?: boolean;
}): Promise<void> => {
  const action = isDeleted ? 'odstránený' : 'zablokovaný';
  const title = isDeleted ? 'Účet bol odstránený' : 'Účet bol zablokovaný';
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; margin-bottom: 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">${title}</h1>
      </div>
      <div style="padding: 24px; color: #333333;">

        <p>Dobrý deň,  <strong>${name}</strong>,</p>

        <p>Váš účet na platforme FRAFOL bol naším administrátorským tímom <strong>${action}</strong>.
        </p>

        ${reason ? `
        <div style="background-color: #fff3f3; border-left: 4px solid #e53935; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          <strong>Dôvod:</strong><br/>${reason}
        </div>` : ''}
        <p style="font-size: 14px; color: #555;">
          Ak si myslíte, že došlo k omylu, kontaktujte nás na adrese
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>
        ${policiesSection()}
        <p style="margin-top: 32px;">S pozdravom<br /><strong>Frafol</strong></p>
      </div>
      ${emailFooter()}
    </div>
  `;
  await sendEmail(sentTo, `Váš účet na platforme FRAFOL bol ${isDeleted ? 'odstránený' : 'zablokovaný'}`, emailBody);
};

const accountDeleteRequestAdminEmail = async ({
  sentTo,
  name,
  reason,
}: {
  sentTo: string;
  name?: string;
  reason?: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img 
          src="${logoUrl}" 
          alt="Frafol Logo" 
          style="max-width: 150px; margin-bottom: 12px;" 
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Account Deletion Request
        </h1>
      </div>

      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  Admin,</p>

        <p>
          <strong>${name}</strong> has requested to delete their Frafol account.
        </p>

        ${
          reason
            ? `
          <div style="background-color: #fff8e1; border-left: 4px solid #f9a825; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
            <strong>Dôvod:</strong><br/>
            ${reason}
          </div>
        `
            : ''
        }

        <p style="font-size: 14px; color: #555;">
          Please review the account deletion request and take the appropriate action from the admin panel.
        </p>

        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(
    sentTo,
    'New Account Deletion Request',
    emailBody,
  );
};

const accountDeleteRejectedEmail = async ({
  sentTo,
  name,
  reason,
}: {
  sentTo: string;
  name: string;
  reason?: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; margin-bottom: 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Vaša žiadosť o odstránenie účtu bola zamietnutá</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${name}</strong>,</p>
        <p>
          Vašu žiadosť o odstránenie účtu FRAFOL posúdil náš administrátorský tím a bola <strong>zamietnutá</strong>. Váš účet zostáva aktívny.
        </p>
        ${reason ? `
        <div style="background-color: #fff3f3; border-left: 4px solid #e53935; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          <strong>Dôvod:</strong><br/>${reason}
        </div>` : ''}
        <p style="font-size: 14px; color: #555;">
          Ak máte otázky alebo chcete podať novú žiadosť, kontaktujte nás na adrese
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>
        ${policiesSection()}
        ${regardsSection}
      </div>
      ${emailFooter()}
    </div>
  `;
  await sendEmail(sentTo, 'Žiadosť o odstránenie účtu bola zamietnutá', emailBody);
};

const frafolChoiceRenewalSuccessEmail = async ({
  sentTo,
  name,
  orderId,
  planName,
  planDays,
  amount,
  vatAmount = 0,
  currency = 'EUR',
  purchaseDate,
  expiryDate,
  transactionId,
  paymentMethod,
  companyName,
  ICO,
  DIC,
  IC_DPH,
  streetAddress,
  town,
  country,
}: FrafolChoiceEmailParams): Promise<void> => {
  const emailBody = `
  <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;background-color:#fff;">
    <div style="background-color:${primaryColor};text-align:center;padding:24px;">
      <img src="${logoUrl}" alt="Frafol Logo" style="max-width:150px;display:block;margin:0 auto 12px;" />
      <h1 style="color:#fff;margin:0;font-size:22px;">Služba Odporúča Frafol bola obnovená ✅</h1>
    </div>
    <div style="padding:24px;color:#333;">
      <p>Dobrý deň,  <strong>${name}</strong>,</p>
      <p>Služba <strong>Odporúča Frafol</strong> bola <strong>úspešne obnovená</strong>. Všetky výhody môžete naďalej využívať bez prerušenia.</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;color:#333;margin:16px 0;">
        ${orderId ? `<tr><td style="padding:6px 0;color:#777;">Číslo objednávky</td><td style="padding:6px 0;text-align:right;">${orderId}</td></tr>` : ''}
        ${planName ? `<tr><td style="padding:6px 0;color:#777;">Program</td><td style="padding:6px 0;text-align:right;">${planName}</td></tr>` : ''}
        ${planDays ? `<tr><td style="padding:6px 0;color:#777;">Trvanie</td><td style="padding:6px 0;text-align:right;">${planDays} days</td></tr>` : ''}
        ${amount !== undefined ? `<tr><td style="padding:6px 0;color:#777;">Zaplatená suma</td><td style="padding:6px 0;text-align:right;font-weight:bold;">${amount} ${currency}</td></tr>` : ''}
        ${purchaseDate ? `<tr><td style="padding:6px 0;color:#777;">Dátum obnovenia</td><td style="padding:6px 0;text-align:right;">${purchaseDate}</td></tr>` : ''}
        ${expiryDate ? `<tr><td style="padding:6px 0;color:#777;">Platné do</td><td style="padding:6px 0;text-align:right;color:${primaryColor};font-weight:bold;">${expiryDate}</td></tr>` : ''}
      </table>
      <hr style="border:none;border-top:1px solid #e0e0e0;margin:16px 0;" />
      <p style="font-size:13px;color:#777;">Faktúru za obnovenie služby nájdete v prílohe e-mailu vo formáte PDF. Uschovajte si ju.</p>

      <div style="text-align:center;margin:28px 0;">
        <a href="${clientUrl}/dashboard/professional/frafol-choice" style="display:inline-block;padding:12px 22px;background-color:${primaryColor};color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:bold;">Zobraziť a stiahnuť faktúru</a>
      </div>

      ${policiesSection()}

      <p style="margin-top:24px;font-size:14px;">Máte otázky? Kontaktujte nás na <a href="mailto:${supportEmail}" style="color:${primaryColor};text-decoration:none;">${supportEmail}</a></p>
      
      ${regardsSection()}
    </div>
    ${emailFooter()}
  </div>`;

  let attachments: { filename: string; content: Buffer; contentType?: string }[] | undefined;
  try {
    if (amount !== undefined && orderId) {
      const pdfBuffer = await generateFrafolChoiceInvoicePdf({
        invoiceNumber: orderId,
        invoiceDate: purchaseDate || new Date().toLocaleDateString('en-GB'),
        transactionId: transactionId || orderId,
        paymentMethod,
        professionalName: name,
        companyName,
        ICO,
        DIC,
        IC_DPH,
        streetAddress,
        town,
        country,
        planDays: planDays || 0,
        basePrice: amount - vatAmount,
        vatAmount,
        totalPrice: amount,
        currency,
      });
      attachments = [
        { filename: `Frafol-Choice-Invoice-${orderId}.pdf`, content: pdfBuffer, contentType: 'application/pdf' },
      ];
    }
  } catch (err) {
    console.error('❌ Failed to generate Frafol Choice renewal invoice PDF:', err);
  }

  await sendEmail(sentTo, 'Odporúča Frafol – potvrdenie obnovenia platby', emailBody, undefined, attachments);
};

const frafolChoiceRenewalFailedEmail = async ({
  sentTo,
  name,
  expiryDate,
}: {
  sentTo: string;
  name: string;
  expiryDate?: string;
}): Promise<void> => {
  const emailBody = `
  <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;background-color:#fff;">
    <div style="background-color:${primaryColor};text-align:center;padding:24px;">
      <img src="${logoUrl}" alt="Frafol Logo" style="max-width:150px;display:block;margin:0 auto 12px;" />
      <h1 style="color:#fff;margin:0;font-size:22px;">Platba sa nepodarila</h1>
    </div>
    <div style="padding:24px;color:#333;">
      <p>Dobrý deň,  <strong>${name}</strong>,</p>

      <p>Nepodarilo sa nám spracovať platbu za obnovenie služby <strong>Odporúča Frafol</strong>.</p>

      <div style="background-color:#fff3f3;border-left:4px solid #e53935;padding:14px 18px;border-radius:4px;margin:20px 0;font-size:14px;color:#555;">
        <strong>Vyžaduje sa Vaša pozornosť:</strong> Skúste iný spôsob platby, aby ste neprišli o výhody Odporúča Frafol.
        ${expiryDate ? `<br/>Vaša aktuálna služba zostáva aktívna do <strong>${expiryDate}</strong>.` : ''}
      </div>
      <div style="text-align:center;margin:24px 0;">
        <a href="${clientUrl}/dashboard/professional/subscription" style="display:inline-block;padding:12px 22px;background-color:${primaryColor};color:#fff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:bold;">Zmeniť spôsob platby</a>
      </div>
      <p style="font-size:14px;color:#555;">Ak potrebujete pomoc, kontaktujte nás na adrese <a href="mailto:${supportEmail}" style="color:${primaryColor};text-decoration:none;">${supportEmail}</a>.</p>
      ${policiesSection()}
      ${regardsSection()}
    </div>
    ${emailFooter()}
  </div>`;
  await sendEmail(sentTo, 'Odporúča Frafol – platba sa nepodarila, aktualizujte spôsob platby', emailBody);
};

const frafolChoiceExpiringSoonEmail = async ({
  sentTo,
  name,
  expiryDate,
  daysLeft,
}: {
  sentTo: string;
  name: string;
  expiryDate: string;
  daysLeft: number;
}): Promise<void> => {
  const emailBody = `
  <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;background-color:#fff;">
    <div style="background-color:${primaryColor};text-align:center;padding:24px;">
      <img src="${logoUrl}" alt="Frafol Logo" style="max-width:150px;display:block;margin:0 auto 12px;" />
      <h1 style="color:#fff;margin:0;font-size:22px;">Platnosť Odporúča Frafol sa čoskoro skončí</h1>
    </div>
    <div style="padding:24px;color:#333;">
      <p>Dobrý deň,  <strong>${name}</strong>,</p>

      <p>Platnosť služby <strong>Odporúča Frafol</strong> vyprší o <strong>${daysLeft} ${daysLeft === 1 ? 'deň' : 'dní'}</strong>, dňa</p>

      <div style="background-color:#fff8e1;border-left:4px solid #f5a623;padding:14px 18px;border-radius:4px;margin:20px 0;font-size:14px;color:#555;">

        <strong>Nestrácajte svoje výhody!</strong> Obnovte službu, aby ste si zachovali zvýraznený profil, prednostné umiestnenie a označenie „Odporúča Frafol“.
      </div>
      <div style="text-align:center;margin:24px 0;">
        <a href="${clientUrl}/dashboard/professional/subscription" style="display:inline-block;padding:12px 22px;background-color:${primaryColor};color:#fff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:bold;">Obnoviť Odporúča Frafol</a>
      </div>
      <p style="font-size:14px;color:#555;">Máte otázky? Kontaktujte nás na <a href="mailto:${supportEmail}" style="color:${primaryColor};text-decoration:none;">${supportEmail}</a></p>
      ${policiesSection()}
      ${regardsSection()}
    </div>
    ${emailFooter()}
  </div>`;
  await sendEmail(sentTo, `Platnosť Odporúča Frafol vyprší o ${daysLeft} ${daysLeft === 1 ? 'deň' : 'dní'} – obnovte ho`, emailBody);
};

const frafolChoiceExpiredEmail = async ({
  sentTo,
  name,
}: {
  sentTo: string;
  name: string;
}): Promise<void> => {
  const emailBody = `
  <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;background-color:#fff;">
    <div style="background-color:${primaryColor};text-align:center;padding:24px;">
      <img src="${logoUrl}" alt="Frafol Logo" style="max-width:150px;display:block;margin:0 auto 12px;" />
      <h1 style="color:#fff;margin:0;font-size:22px;">Platnosť Odporúča Frafol vypršala</h1>
    </div>
    <div style="padding:24px;color:#333;">
      <p>Dobrý deň,  <strong>${name}</strong>,</p>

      <p>Platnosť služby <strong>Odporúča Frafol</strong> vypršala. Váš profil sa opäť zobrazuje štandardným spôsobom.</p>

      <div style="background-color:#fff3f3;border-left:4px solid #e53935;padding:14px 18px;border-radius:4px;margin:20px 0;font-size:14px;color:#555;">
        <strong>Už nemáte prístup k týmto výhodám:</strong>
        <ul style="margin:8px 0 0;padding-left:16px;">
          <li>Zvýraznený profil a prednostné umiestnenie</li>
          <li>Zvýraznenie na úvodnej stránke FRAFOL</li>
          <li>Označenie Odporúča Frafol na Vašom profile</li>
        </ul>
      </div>
      <p style="font-size:14px;color:#555;">Obnovte si Odporúča Frafol a získajte tieto výhody späť.</p>
      <div style="text-align:center;margin:24px 0;">
        <a href="${clientUrl}/dashboard/professional/subscription" style="display:inline-block;padding:12px 22px;background-color:${primaryColor};color:#fff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:bold;">Obnoviť Odporúča Frafol</a>
      </div>
      <p style="font-size:14px;color:#555;">Máte otázky? Kontaktujte nás na <a href="mailto:${supportEmail}" style="color:${primaryColor};text-decoration:none;">${supportEmail}</a></p>
      ${policiesSection()}
      ${regardsSection()}
    </div>
    ${emailFooter()}
  </div>`;
  await sendEmail(sentTo, 'Platnosť Odporúča Frafol vypršala – obnovte ho a získajte výhody späť', emailBody);
};

const frafolChoiceCancelledByAdminEmail = async ({
  sentTo,
  name,
  reason,
}: {
  sentTo: string;
  name: string;
  reason?: string;
}): Promise<void> => {
  const emailBody = `
  <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;background-color:#fff;">
    <div style="background-color:${primaryColor};text-align:center;padding:24px;">
      <img src="${logoUrl}" alt="Frafol Logo" style="max-width:150px;display:block;margin:0 auto 12px;" />
      <h1 style="color:#fff;margin:0;font-size:22px;">Služba Odporúča Frafol bola zrušená</h1>
    </div>
    <div style="padding:24px;color:#333;">

      <p>Dobrý deň,  <strong>${name}</strong>,</p>

      <p>Služba <strong>Odporúča Frafol</strong> bola <strong>zrušená administrátorom</strong>. Váš profil sa opäť zobrazuje štandardným spôsobom.</p>

      ${reason ? `
      <div style="background-color:#fff3f3;border-left:4px solid #e53935;padding:14px 18px;border-radius:4px;margin:20px 0;font-size:14px;color:#555;">
        <strong>Dôvod:</strong><br/>${reason}
      </div>` : ''}
      <div style="background-color:#fff3f3;border-left:4px solid #e53935;padding:14px 18px;border-radius:4px;margin:20px 0;font-size:14px;color:#555;">
        <strong>Už nemáte prístup k týmto výhodám:</strong>
        <ul style="margin:8px 0 0;padding-left:16px;">
          <li>Zvýraznený profil a prednostné umiestnenie</li>
          <li>Zvýraznenie na úvodnej stránke FRAFO</li>
          <li>Označenie Odporúča Frafol na Vašom profile</li>
        </ul>
      </div>
      <p style="font-size:14px;color:#555;">
        Ak si myslíte, že došlo k omylu, kontaktujte nás na adrese 
        <a href="mailto:${supportEmail}" style="color:${primaryColor};text-decoration:none;">${supportEmail}</a>.
      </p>
      ${policiesSection()}
      ${regardsSection()}
    </div>
    ${emailFooter()}
  </div>`;
  await sendEmail(sentTo, 'Služba Odporúča Frafol bola zrušená', emailBody);
};

const sendCommentOrReplyEmail = async ({
  sentTo,
  receiverId,
  receiverName,
  actorName,
  communityId,
  communityTitle,
  commentText,
  isReply,
}: {
  sentTo: string;
  receiverId: string;
  receiverName: string;
  actorName: string;
  communityId: string;
  communityTitle: string;
  commentText: string;
  isReply: boolean;
}): Promise<void> => {
  const action = isReply ? 'odpovedal(a) na komentár k' : 'komentoval';
  const subject = isReply ? 'Nová odpoveď na váš príspevok' : 'Nový komentár k vášmu príspevku';

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          ${subject}
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>
          <strong>${actorName}</strong> ${action} váš príspevok
          <strong>"${communityTitle}"</strong>.
        </p>

        <div style="
          background-color: #f4f6fb;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #333;
          font-style: italic;
        ">
          "${commentText}"
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/forums/${communityId}" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Zobraziť príspevok
          </a>
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">
            ${supportEmail}
          </a>.
        </p>


        ${regardsSection()}

      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, subject, emailBody);
};

const sendBookingRequestEmail = async ({
  sentTo,
  receiverName,
  senderName,
  orderType,
  serviceType,
  packageName,
}: {
  sentTo: string;
  receiverName: string;
  senderName: string;
  orderType: 'direct' | 'custom';
  serviceType?: string;
  packageName?: string;
}): Promise<void> => {
  const isDirectBooking = orderType === 'direct';
  const orderLabel = isDirectBooking
    ? packageName ? `"${packageName}"` : 'Balík'
    : getServiceTypeLabel(serviceType?.trim()) || 'service';

  const headerLevel = isDirectBooking ? "Nová objednávka balíka" : "Nový dopyt na fotenie alebo natáčanie"

  const message = isDirectBooking ? `používateľ <strong>${senderName}</strong> si objednal váš balík ${orderLabel}` : `používateľ <strong>${senderName}</strong> vám poslal nový dopyt s podrobnosťami o ${orderLabel}.`

  const actionRequired = isDirectBooking? 'Skontrolujte podrobnosti objednávky a prijmite alebo zamietnite ju vo svojom účte.' : 'Pozrite si požiadavky a pripravte ponuku na mieru.'

  const btnName = isDirectBooking?'Zobraziť objednávku': 'Zobraziť dopyt';


  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          ${headerLevel}
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>

        <p>
          ${message}
        </p>

        <div style="
          background-color: #fdf0ec;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          <strong>${actionRequired}</strong>
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/event-orders" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            ${btnName}
          </a>
        </div>

        ${supportEmailSection()}
        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Nový dopyt od používateľa ${senderName}`, emailBody);
};

const sendOrderAcceptedEmail = async ({
  sentTo,
  clientName,
  serviceProviderName,
  orderType,
  serviceType,
  title,
  packageName,
}: {
  sentTo: string;
  clientName: string;
  serviceProviderName: string;
  orderType: 'direct' | 'custom';
  serviceType?: string;
  title: string;
  packageName?: string;
}): Promise<void> => {

  const orderLabel =
    orderType === 'direct'
      ? packageName ? `"${packageName}"` : 'Váš balík.'
      : packageName || title || serviceType || 'Rezervácia';


  // direct (package) order → "accepted" tab, custom order → "orderOffer" tab
  const dynamicLink =
    orderType === 'direct'
      ? `${clientUrl}/dashboard/my-account/orders?tab=accepted`
      : `${clientUrl}/dashboard/my-account/orders?tab=orderOffer`;

  // direct (package) order and custom order use different subjects; the header uses the same text
  const subject =
    orderType === 'direct'
      ? 'Máte novú cenovú ponuku'
      : 'Váš balík je pripravený na zaplatenie';

  // package: "schválil vašu žiadosť o balík "X"" / custom: "pre vás pripravil cenovú ponuku na X"
  const actionText =
    orderType === 'direct'
      ? packageName
        ? `schválil vašu žiadosť o balík <strong>"${packageName}"</strong>`
        : 'schválil vašu žiadosť o balík'
      : `pre vás pripravil cenovú ponuku na <strong>${orderLabel}</strong>`;

  const nextStepText =
    orderType === 'direct'
      ? 'Zaplaťte balík kartou online a potvrďte tak rezerváciu. Na zaplatenie máte 3 dni od schválenia žiadosti, potom sa žiadosť automaticky zruší.'
      : 'Pozrite si ponuku. Zaplatením kartou online ju prijmete a potvrdíte rezerváciu. Na zaplatenie máte 3 dni od doručenia tejto ponuky, potom sa žiadosť automaticky zruší.';

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          ${subject}
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${clientName}</strong>,</p>

        <p>
          tvorca <strong>${serviceProviderName}</strong> ${actionText}.
        </p>

        <div style="
          background-color: #f0fdf4;
          border-left: 4px solid #22c55e;
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          <strong>Ďalší krok: </strong> ${nextStepText}
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${dynamicLink}" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            ${orderType === 'direct' ? 'Dokončiť platbu' : 'Pozrieť ponuku'}
          </a>
        </div>

        ${supportEmailSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, subject, emailBody);
};

const sendPaymentSuccessEmail = async ({
  sentTo,
  receiverName,
  clientName,
  title,
  orderType,
  serviceType,
  packageName,
  eventDate,
}: {
  sentTo: string;
  receiverName: string;
  clientName: string;
  title: string;
  orderType: 'direct' | 'custom';
  serviceType?: string;
  packageName?: string;
  eventDate?: Date;
}): Promise<void> => {
  const orderLabel =
    orderType === 'direct'
      ? packageName ? `"${packageName}"` : 'Váš balík'
      : `${title} – ${serviceType || 'rezerváciu'}`;

  const orderTab =
    eventDate && new Date(eventDate) > new Date() ? 'upcoming' : 'inProgress';

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Objednávka bola zaplatená
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>
          používateľ <strong>${clientName}</strong> úspešne zaplatil za objednávku služby <strong>${orderLabel}</strong>.
        </p>

        <div style="
          background-color: #f0fdf4;
          border-left: 4px solid #22c55e;
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          <strong>Objednávka je potvrdená.</strong> Môžete sa začať pripravovať na jej realizáciu.
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/event-orders?tab=${orderTab}" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Zobraziť objednávku
          </a>
        </div>

        ${supportEmailSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, 'Objednávka bola zaplatená', emailBody);
};

const sendNewMessageEmail = async ({
  sentTo,
  receiverId,
  receiverName,
  senderName,
  messageText,
}: {
  sentTo: string;
  receiverId: string;
  receiverName: string;
  senderName: string;
  messageText: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Nová správa
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>dostali ste novú správu od používateľa <strong>${senderName}</strong>.</p>

        <div style="
          background-color: #f4f6fb;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #333;
        ">
          ${messageText}
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/message" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Odpovedať na správu
          </a>
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na 
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">
            ${supportEmail}
          </a>.
        </p>

        <p style="margin-top: 32px;">
          S pozdravom<br />
          Frafol
        </p>

      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(
    sentTo,
    `Nová správa od ${senderName}`,
    emailBody,
  );
};

const sendDeliveryAcceptedEmail = async ({
  sentTo,
  receiverName,
  clientName,
  serviceType,
  packageName,
}: {
  sentTo: string;
  receiverName: string;
  clientName: string;
  serviceType?: string;
  packageName?: string;
}): Promise<void> => {
  const serviceTypeLabel = getServiceTypeLabel(serviceType);
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Objednávka bola úspešne dokončená ✅
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>
          máme dobrú správu! Klient <strong>${clientName}</strong> potvrdil prevzatie objednávky <strong>${serviceTypeLabel}${packageName ? ` – ${packageName}` : ''}</strong>. Peniaze vám budú odoslané na bankový účet uvedený vo vašom profile do 15 kalendárnych dní.
        </p>

        <div style="
          background-color: #f0fdf4;
          border-left: 4px solid #22c55e;
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          Objednávka bola úspešne dokončená. Skvelá práca!
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/event-orders?tab=delivered" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Zobraziť objednávku
          </a>
        </div>

        ${supportEmailSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, 'Klient potvrdil prevzatie objednávky', emailBody);
};

const sendReviewRequestEmail = async ({
  sentTo,
  receiverName,
  serviceProviderName,
  serviceType,
  packageName,
}: {
  sentTo: string;
  receiverName: string;
  serviceProviderName: string;
  serviceType?: string;
  packageName?: string;
}): Promise<void> => {
  const serviceTypeLabel = getServiceTypeLabel(serviceType) || 'Objednávka';

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Ako hodnotíte svoju skúsenosť? ⭐
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>

        <p>
          Vaša objednávka u <strong>${serviceProviderName}</strong> za službu <strong>${serviceTypeLabel}${packageName ? ` – ${packageName}` : ''}</strong> bola označená ako odovzdaná.
        </p>

        <div style="
          background-color: #f4f6fb;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          Budeme radi, ak sa podelíte o svoju skúsenosť. Napíšte recenziu na <strong>${serviceProviderName}</strong> – pomôžete tak ďalším klientom aj našej komunite tvorcov.
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/my-account/reviews?tab=pendingReviews" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Napísať recenziu
          </a>
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">
            ${supportEmail}
          </a>.
        </p>

        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Ako hodnotíte svoju skúsenosťs fotením alebo natáčaním?`, emailBody);
};

const sendReviewSubmittedEmail = async ({
  sentTo,
  receiverName,
  reviewerName,
  rating,
  message,
  serviceType,
  isAnonymous,
}: {
  sentTo: string;
  receiverName: string;
  reviewerName: string;
  rating: number;
  message?: string;
  serviceType?: string;
  isAnonymous?: boolean;
}): Promise<void> => {
  const serviceTypeLabel = getServiceTypeLabel(serviceType) || 'order';
  const displayName = isAnonymous ? 'Anonymný klient' : reviewerName;
  const starsDisplay = '⭐'.repeat(Math.max(0, Math.min(5, Math.round(rating))));

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Dostali ste nové hodnotenie ⭐
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>
          <strong>${displayName}</strong> zanechal/a hodnotenie k vašej objednávke <strong>${serviceTypeLabel}</strong>.
        </p>

        <div style="
          background-color: #fdf0ec;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          <p style="margin: 0 0 8px; font-size: 18px;">${starsDisplay} (${rating}/5)</p>
          ${message ? `<p style="margin: 0;">"${message}"</p>` : ''}
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/review" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Zobraziť hodnotenie
          </a>
        </div>

        ${supportEmailSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Nové hodnotenie od klienta | Frafol`, emailBody);
};

const sendCancelRequestDeclinedEmail = async ({
  sentTo,
  receiverName,
  declinedByName,
  serviceType,
  title,
  reason,
  receiverRole,
  eventDate,
}: {
  sentTo: string;
  receiverName: string;
  declinedByName: string;
  serviceType?: string;
  title: string;
  reason?: string;
  receiverRole?: string;
  eventDate?: Date;
}): Promise<void> => {
  // Clients (user/company) -> their orders page;
  // professionals -> upcoming or in-progress tab depending on the event date
  const isClient = receiverRole === 'user' || receiverRole === 'company';
  const orderUrl = isClient
    ? `${clientUrl}/dashboard/my-account/orders?tab=currentOrder`
    : `${clientUrl}/dashboard/professional/event-orders?tab=${
        eventDate && new Date(eventDate) > new Date() ? 'upcoming' : 'inProgress'
      }`;

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Žiadosť o zrušenie bola zamietnutá
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>
          tvorca <strong>${declinedByName}</strong> zamietol vašu žiadosť o zrušenie objednávky <strong>${title || serviceType || 'Objednávka'}</strong>. Objednávka bude pokračovať podľa pôvodnej dohody.
        </p>

        ${reason ? `
        <div style="
          background-color: #fff3f3;
          border-left: 4px solid #e53935;
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          <strong>Dôvod odmietnutia:</strong><br/>
          ${reason}
        </div>` : ''}

        <div style="text-align: center; margin: 28px 0;">
          <a href="${orderUrl}" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Zobraziť objednávku
          </a>
        </div>

        ${supportEmailSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, 'Vaša žiadosť o zrušenie bola zamietnutá', emailBody);
};

const sendCancelRequestEmail = async ({
  sentTo,
  receiverName,
  requesterName,
  serviceType,
  title,
  reason,
  receiverRole,
  receiverIsClient,
}: {
  sentTo: string;
  receiverName: string;
  requesterName: string;
  serviceType?: string;
  title: string;
  reason?: string;
  receiverRole: string;
  // true  → the customer receives it (the PROFESSIONAL asked to cancel)
  // false → the professional receives it (the CLIENT asked to cancel)
  // When not given, fall back to the receiver's role.
  receiverIsClient?: boolean;
}): Promise<void> => {

  const isClientReceiver =
    receiverIsClient ?? !['photographer', 'videographer', 'both'].includes(receiverRole);

  const reviewRequestUrl = isClientReceiver
    ? `${clientUrl}/dashboard/my-account/orders?tab=cancelRequest`
    : `${clientUrl}/dashboard/professional/event-orders?tab=cancelRequest`;

  const serviceTypeLabel = title || getServiceTypeLabel(serviceType) || 'order';

  // Wording depends on who asked: the customer must see that the PROFESSIONAL wants to cancel
  const headerTitle = isClientReceiver
    ? 'Profesionál požiadal o zrušenie objednávky'
    : 'Klient požiadal o zrušenie objednávky';
  const requesterLabel = isClientReceiver ? 'Profesionál' : 'Klient';
  const subject = isClientReceiver
    ? 'Profesionál požiadal o zrušenie Vašej objednávky – vyžaduje sa odpoveď'
    : 'Žiadosť o zrušenie objednávky – vyžaduje sa odpoveď';

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          ${headerTitle}
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>
          ${requesterLabel} <strong>${requesterName}</strong> požiadal(a) o zrušenie objednávky <strong>${serviceTypeLabel}</strong>. Pozrite si žiadosť a rozhodnite, či ju schválite alebo zamietnete.
        </p>

        ${reason ? `
        <div style="
          background-color: #fff8e1;
          border-left: 4px solid #f5a623;
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          <strong>Dôvod zrušenia:</strong><br/>
          ${reason}
        </div>` : ''}

        <div style="text-align: center; margin: 28px 0;">
          <a href="${reviewRequestUrl}" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Odpovedať na žiadosť
          </a>
        </div>

        ${supportEmailSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, subject, emailBody);
};

const sendRefundRequiredEmail = async ({
  sentTo,
  adminName,
  cancellerName,
  orderId,
  serviceType,
  customerEmail,
  paidAmount,
}: {
  sentTo: string;
  adminName: string;
  cancellerName: string;
  orderId: string;
  serviceType?: string;
  customerEmail?: string;
  paidAmount?: number;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Možné vrátenie platby – zrušená objednávka
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${adminName}</strong>,</p>

        <p>
          Objednávka bola zrušená a môže byť potrebné <strong>vrátenie platby</strong>. Skontrolujte podrobnosti nižšie a vykonajte potrebné kroky.
        </p>

        <div style="
          background-color: #fff3f3;
          border: 1px dashed #e53935;
          padding: 20px;
          border-radius: 6px;
          margin: 24px 0;
        ">
          <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #333;">
            <tr>
              <td style="padding: 6px 0; color: #777;">Číslo objednávky</td>
              <td style="padding: 6px 0; text-align: right; font-weight: bold;">${orderId}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #777;">Zrušil(a)</td>
              <td style="padding: 6px 0; text-align: right;">${cancellerName}</td>
            </tr>
            ${serviceType ? `
            <tr>
              <td style="padding: 6px 0; color: #777;">Typ služby</td>
              <td style="padding: 6px 0; text-align: right;">${serviceType}</td>
            </tr>` : ''}
            ${customerEmail ? `
            <tr>
              <td style="padding: 6px 0; color: #777;">E-mail zákazníka</td>
              <td style="padding: 6px 0; text-align: right;">${customerEmail}</td>
            </tr>` : ''}
            ${paidAmount !== undefined ? `
            <tr>
              <td style="padding: 6px 0; color: #777;">Zaplatená suma</td>
              <td style="padding: 6px 0; text-align: right; font-weight: bold; color: #e53935;">${paidAmount.toFixed(2)} EUR</td>
            </tr>` : ''}
          </table>
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/order-management" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Skontrolovať objednávku
          </a>
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte náš tím podpory na adrese
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">
            ${supportEmail}
          </a>.
        </p>

        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, 'Možné vrátenie platby – zrušená objednávka', emailBody);
};

const sendDeliveryRequestEmail = async ({
  sentTo,
  receiverName,
  senderName,
  orderType,
  serviceType,
  packageName,
  deliveryLink,
  deliveryMessage,
}: {
  sentTo: string;
  receiverName: string;
  senderName: string;
  orderType: 'direct' | 'custom';
  serviceType?: string;
  packageName?: string;
  deliveryLink: string;
  deliveryMessage?: string;
}): Promise<void> => {
  const orderLabel =
    orderType === 'direct'
      ? packageName
        ? `"${packageName}"`
        : 'Vaša objednávka'
      : packageName || serviceType || 'booking';

  const emailBody = `
    <div style="
      font-family: Arial, sans-serif;
      max-width: 600px;
      margin: 0 auto;
      border: 1px solid #e0e0e0;
      border-radius: 8px;
      overflow: hidden;
      background-color: #ffffff;
    ">

      <!-- Header -->
      <div style="
        background-color: ${primaryColor};
        text-align: center;
        padding: 24px;
      ">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="
            max-width: 150px;
            height: auto;
            display: block;
            margin: 0 auto 12px;
          "
        />

        <h1 style="
          color: #ffffff;
          margin: 0;
          font-size: 22px;
        ">
          Objednávka je pripravená
        </h1>
      </div>

      <!-- Body -->
      <div style="
        padding: 24px;
        color: #333333;
      ">

        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>
          Vaše fotografie alebo video od tvorcu <strong>${senderName}</strong> sú pripravené! Pozrite si objednávku <strong>${orderLabel}</strong> a potvrďte jej prevzatie.
        </p>

        ${
          deliveryMessage
            ? `
              <div style="
                background-color: #f8f8f8;
                border-left: 4px solid ${primaryColor};
                padding: 14px 18px;
                border-radius: 4px;
                margin: 20px 0;
                font-size: 14px;
                color: #555555;
              ">
                <strong>Správa od ${senderName}:</strong>
                <p style="
                  margin: 8px 0 0;
                  line-height: 1.6;
                ">
                  ${deliveryMessage}
                </p>
              </div>
            `
            : ''
        }

        <!-- Delivery Link -->
        <div style="
          background-color: #fdf0ec;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555555;
        ">
          <strong>Odkaz na hotovú prácu:</strong>

          <p style="
            margin: 8px 0 0;
            word-break: break-all;
          ">
            <a
              href="${deliveryLink}"
              target="_blank"
              rel="noopener noreferrer"
              style="
                color: ${primaryColor};
                text-decoration: none;
              "
            >
              ${deliveryLink}
            </a>
          </p>
        </div>

        <!-- Action Required -->
        <div style="
          background-color: #fdf0ec;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555555;
        ">
          Na prezretie fotiek alebo videí a potvrdenie ich prevzatia máte 7 dní. Ak dovtedy prevzatie nepotvrdíte ani dodanie nezamietnete, potvrdí sa automaticky.
        </div>


        <!-- Review Delivery -->
        <div style="
          text-align: center;
          margin: 16px 0 28px;
        ">
          <a
            href="${clientUrl}/dashboard/my-account/orders?tab=toConfirm"
            style="
              display: inline-block;
              padding: 12px 22px;
              background-color: #ffffff;
              color: ${primaryColor};
              border: 1px solid ${primaryColor};
              text-decoration: none;
              border-radius: 6px;
              font-size: 14px;
              font-weight: bold;
            "
          >
            Pozrieť objednávku
          </a>
        </div>

        ${supportEmailSection()}

        ${regardsSection()}

      </div>

      ${emailFooter()}

    </div>
  `;

  await sendEmail(
    sentTo,
    'Vaše fotografie alebo video sú pripravené!',
    emailBody,
  );
};

const sendExtensionRequestEmail = async ({
  sentTo,
  receiverName,
  senderName,
  serviceType,
  reason,
  packageName
}: {
  sentTo: string;
  receiverName: string;
  senderName: string;
  serviceType?: string;
  reason?: string;
  packageName?: string;
}): Promise<void> => {
  const serviceTypeLabel = packageName || getServiceTypeLabel(serviceType) || 'order';
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Žiadosť o predĺženie termínu
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>
          <strong>${senderName}</strong> požiadal o predĺženie termínu odovzdania <strong>${serviceTypeLabel}</strong>.
        </p>

        ${reason ? `
        <div style="
          background-color: #fdf0ec;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          <strong>Dôvod: </strong> ${reason}
        </div>` : ''}

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/my-account/extension-requests" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Odpovedať na žiadosť
          </a>
        </div>

        ${supportEmailSection()}
        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, 'Žiadosť o predĺženie termínu', emailBody);
};

const sendExtensionAcceptedEmail = async ({
  sentTo,
  receiverName,
  senderName,
  serviceType,
  newDeliveryDate,
}: {
  sentTo: string;
  receiverName: string;
  senderName: string;
  serviceType?: string;
  newDeliveryDate?: Date;
}): Promise<void> => {
  const dateStr = newDeliveryDate
    ? new Date(newDeliveryDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    : 'the new agreed date';

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Predĺženie termínu schválené
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>
          klient <strong>${senderName}</strong> schválil vašu žiadosť o predĺženie termínu objednávky <strong>${serviceType || 'order'}</strong>.
        </p>

        <div style="
          background-color: #f0fdf4;
          border-left: 4px solid #16a34a;
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          <strong>Nový termín odovzdania: </strong> ${dateStr}
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/event-orders?tab=inProgress" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Zobraziť objednávku
          </a>
        </div>

        ${supportEmailSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, 'Predĺženie termínu schválené', emailBody);
};

const sendExtensionRejectedEmail = async ({
  sentTo,
  receiverName,
  senderName,
  serviceType,
  title,
  reason,
}: {
  sentTo: string;
  receiverName: string;
  senderName: string;
  serviceType?: string;
  title: string;
  reason?: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Žiadosť o predĺženie termínu zamietnutá
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>
          klient <strong>${senderName}</strong> zamietol vašu žiadosť o predĺženie termínu objednávky pre <strong>${title || serviceType || 'order'}</strong>.
        </p>

        ${reason ? `
        <div style="
          background-color: #fdf0ec;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          <strong>Dôvod: </strong> ${reason}
        </div>` : ''}

        ${supportEmailSection()}

        ${regardsSection()}

      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, 'Žiadosť o predĺženie termínu zamietnutá', emailBody);
};

const sendOrderDeclinedEmail = async ({
  sentTo,
  receiverName,
  senderName,
  orderType,
  serviceType,
  packageName,
  status,
  reason,
}: {
  sentTo: string;
  receiverName: string;
  senderName: string;
  orderType: 'direct' | 'custom';
  serviceType?: string;
  packageName?: string;
  status: 'declined' | 'deliveryRequestDeclined';
  reason?: string;
}): Promise<void> => {
  const isDeliveryDeclined = status === 'deliveryRequestDeclined';

  const subject = isDeliveryDeclined
    ? 'Klient požiadal o úpravu objednávky'
    : 'Vaša žiadosť o ponuku na mieru bola zamietnutá';

  const orderLabel =
    orderType === 'direct'
      ? packageName || serviceType || 'Objednávka'
      : `${packageName} – ${serviceType || 'Rezervácia'}`;

  const bodyText = isDeliveryDeclined
    ? `klient <strong>${senderName}</strong> požiadal o úpravu objednávky <strong>${orderLabel}</strong>. Po vykonaní úprav ju môžete vo svojom profile znova odovzdať.`
    : `tvorca <strong>${senderName}</strong> zamietol vašu žiadosť o <strong>${orderLabel}</strong>.`;

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          ${isDeliveryDeclined ? 'Klient požiadal o úpravu objednávky' : 'Žiadosť bola zamietnutá'}
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>${bodyText}</p>

        <div style="
          background-color: #fdf0ec;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          ${reason
            ? `<strong>Dôvod zamietnutia: </strong> ${reason}`
            : isDeliveryDeclined
              ? 'Prečítajte si spätnú väzbu a pred opätovným odoslaním dodanie upravte.'
              : 'Ak máte otázky alebo si myslíte, že ide o omyl, kontaktujte nás.'}
        </div>

        

        ${isDeliveryDeclined ? `
        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/event-orders?tab=inProgress" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Upraviť objednávku
          </a>
        </div>` : ''}

        ${supportEmailSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, subject, emailBody);
};

const sendOrderCancelledEmail = async ({
  sentTo,
  receiverName,
  senderName,
  title,
  orderType,
  serviceType,
  packageName,
}: {
  sentTo: string;
  receiverName: string;
  senderName: string;
  title: string;
  orderType: 'direct' | 'custom';
  serviceType?: string;
  packageName?: string;
}): Promise<void> => {
  const orderLabel =
    orderType === 'direct'
      ? packageName || serviceType || 'Objednávka'
      : `${title} - ${serviceType || 'rezerváciu'}`;

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Objednávka zrušená
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>
          tvorca <strong>${senderName}</strong> schválil vašu žiadosť o zrušenie objednávky 
          <strong>${orderLabel}</strong>.
        </p>

        <div style="
          background-color: #fdf0ec;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          Ak máte otázky týkajúce sa zrušenia objednávky, kontaktujte nás.
        </div>

        ${supportEmailSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Objednávka bola zrušená`, emailBody);
};

const sendGearMarketplaceApprovedEmail = async ({
  sentTo,
  receiverName,
  itemName,
}: {
  sentTo: string;
  receiverName: string;
  itemName: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Príslušenstvo schválené</h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>

        <p>
          Vaše príslušenstvo <strong>"${itemName}"</strong> bolo schválené a je teraz dostupné v bazári FRAFOL.
        </p>

        <div style="
          background-color: #f0fdf4;
          border-left: 4px solid #16a34a;
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          Vaše príslušenstvo je teraz viditeľné pre kupujúcich, ktorí si ho môžu objednať.
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/gear-marketPlace" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Zobraziť inzerát
          </a>
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na 
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>

        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Príslušenstvo schválené: "${itemName}"`, emailBody);
};

const sendGearMarketplaceDeclinedEmail = async ({
  sentTo,
  receiverName,
  itemName,
  reason,
}: {
  sentTo: string;
  receiverName: string;
  itemName: string;
  reason?: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Príslušenstvo zamietnuté</h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>

        <p>
          Vaše príslušenstvo 
          <strong>"${itemName}"</strong> nebolo schválené na zverejnenie v bazári FRAFOL.
        </p>

        <div style="
          background-color: #fdf0ec;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          ${reason ? `<strong>Dôvod:</strong> ${reason}` : 'Prečítajte si prosím pravidlá pre inzeráty a v prípade potreby znova odošlite žiadosť.'}
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na 
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>

        
        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Príslušenstvo zamietnuté: "${itemName}"`, emailBody);
};

const sendGearOrderPayoutCompletedEmail = async ({
  sentTo,
  receiverName,
  orderId,
  itemName,
  netAmount,
  currency = 'EUR',
}: {
  sentTo: string;
  receiverName: string;
  orderId: string;
  itemName?: string;
  netAmount?: number;
  currency?: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Platba bola odoslaná ✅</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>
        <p>
          Vaša platba za objednávku z bazára${itemName ? ` <strong>„${itemName}“</strong>` : ''} (číslo objednávky: <strong>${orderId}</strong>) bola úspešne odoslaná.
        </p>

        <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          ${netAmount !== undefined
            ? `<strong>Suma na vyplatenie:</strong> ${netAmount.toFixed(2)} ${currency}`
            : 'Vyplatenie peňazí za túto objednávku bolo potvrdené.'}
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>
        ${policiesSection()}
        ${regardsSection()}
      </div>
      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Platba odoslaná – objednávka ${orderId}`, emailBody);
};

const sendEventOrderPayoutCompletedEmail = async ({
  sentTo,
  receiverName,
  orderId,
  orderType,
  serviceType,
  packageName,
  netAmount,
  currency = 'EUR',
}: {
  sentTo: string;
  receiverName: string;
  orderId: string;
  orderType: 'direct' | 'custom';
  serviceType?: string;
  packageName?: string;
  netAmount?: number;
  currency?: string;
}): Promise<void> => {
  const orderLabel = orderType === 'direct'
    ? packageName || serviceType || 'Objednávka'
    : `${packageName} – ${serviceType || 'Rezervácia'}`;

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Platba bola spracovaná ✅</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>

        <p>
          Vaša platba za <strong>${orderLabel}</strong> (číslo objednávky: <strong>${orderId}</strong>) bola spracovaná a označená ako odoslaná.
        </p>

        <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          ${netAmount !== undefined
            ? `<strong>Suma na vyplatenie:</strong> ${netAmount.toFixed(2)} ${currency}`
            : 'Vyplatenie peňazí za túto objednávku bolo potvrdené.'}
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>
        ${policiesSection()}
        ${regardsSection()}
      </div>
      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Platba spracovaná – objednávka ${orderId}`, emailBody);
};

const sendEventOrderRefundCompletedEmail = async ({
  sentTo,
  receiverName,
  orderId,
  title,
  amount,
  currency = 'EUR',
}: {
  sentTo: string;
  receiverName: string;
  orderId: string;
  title?: string;
  amount?: number;
  currency?: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Vrátenie platby bolo dokončené ✅</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>

        <p>
          Vrátenie platby za zrušenú objednávku${title ? ` <strong>„${title}“</strong>` : ''} (číslo objednávky: <strong>${orderId}</strong>) bolo spracované.
        </p>

        <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          ${amount !== undefined
            ? `<strong>Vrátená suma:</strong> ${amount.toFixed(2)} ${currency}`
            : 'Vrátenie peňazí za túto objednávku bolo potvrdené.'}
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>
        ${policiesSection()}
        ${regardsSection()}
      </div>
      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Vrátenie platby dokončené – objednávka ${orderId}`, emailBody);
};

// ─── Automatic lifecycle emails (auto-cancel after 72h unpaid, auto-delivery after 168h) ──

export type AutoOrderRecipientRole = 'client' | 'professional';

const autoOrderEmailLayout = (
  heading: string,
  receiverName: string,
  paragraphs: string[],
  highlight: string,
  buttonUrl: string,
) => `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">${heading}</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>
        ${paragraphs.map((t) => `<p>${t}</p>`).join('')}
        <div style="background-color: #f4f6fb; border-left: 4px solid ${primaryColor}; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          ${highlight}
        </div>
        <div style="text-align: center; margin: 28px 0;">
          <a href="${buttonUrl}" style="display: inline-block; padding: 12px 22px; background-color: ${primaryColor}; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 14px; font-weight: bold;">
            Zobraziť objednávku
          </a>
        </div>
        ${supportEmailSection()}
        ${regardsSection()}
      </div>
      ${emailFooter()}
    </div>
  `;

// Reminder sent 48 hours BEFORE the order is delivered automatically (120h after the delivery request)
const sendAutoDeliveryReminderEmail = async ({
  sentTo,
  receiverName,
  orderId,
  title,
  kind = 'event',
  receiverRole,
}: {
  sentTo: string;
  receiverName: string;
  orderId: string;
  title?: string;
  kind?: 'event' | 'gear';
  receiverRole?: string;
}): Promise<void> => {
  const label = title ? `<strong>„${title}“</strong> ` : '';

  // Marketplace only: a professional can also BUY gear from another professional, and has a
  // different page for those purchases than a regular client (user / company).
  const isProfessionalBuyer = ['photographer', 'videographer', 'both'].includes(receiverRole || '');

  const buttonUrl =
    kind === 'gear'
      ? isProfessionalBuyer
        ? `${clientUrl}/dashboard/professional/gear-purchases?tab=toConfirm`
        : `${clientUrl}/dashboard/my-account/gear-order?tab=toConfirm`
      : `${clientUrl}/dashboard/my-account/orders?tab=toConfirm`;

  const emailBody = autoOrderEmailLayout(
    'Pripomienka: objednávku si skontrolujte',
    receiverName,
    [
      `Objednávka ${label}(číslo objednávky: <strong>${orderId}</strong>) bola odovzdaná a čaká na vaše potvrdenie. Ak ju nepotvrdíte, bude po nasledujúcich 48 hodinách automaticky doručená.`,
      'Prosím, skontrolujte odovzdanú prácu a pred uplynutím tejto lehoty ju potvrďte, alebo podnikne potrebné kroky (napríklad odmietnuť doručenie).',
    ],
    'Automatické doručenie nastane po nasledujúcich 48 hodinách.',
    buttonUrl,
  );

  await sendEmail(sentTo, `Pripomienka: objednávka ${orderId} bude o 48 hodín automaticky doručená`, emailBody);
};

// Order automatically cancelled because payment was not received within 72 hours
const sendOrderAutoCancelledEmail = async ({
  sentTo,
  receiverName,
  recipientRole,
  orderId,
  title,
  kind = 'event',
}: {
  sentTo: string;
  receiverName: string;
  recipientRole: AutoOrderRecipientRole;
  orderId: string;
  title?: string;
  kind?: 'event' | 'gear';
}): Promise<void> => {

  const label = title ? `<strong>„${title}“</strong> ` : '';
  const isClient = recipientRole === 'client';
  // event (package/custom): 72 hours after acceptance; gear (marketplace): 7 days after the order
  const deadline = kind === 'gear' ? '7 dní' : '72 hodín';

  const buttonUrl =
    kind === 'gear'
      ? isClient
        ? `${clientUrl}/dashboard/my-account/gear-order?tab=cancelled`
        : `${clientUrl}/dashboard/professional/gear-order?tab=cancelled`
      : isClient
        ? `${clientUrl}/dashboard/my-account/orders?tab=cancelled`
        : `${clientUrl}/dashboard/professional/event-orders?tab=cancelled`;

  const emailBody = autoOrderEmailLayout(
    'Objednávka bola automaticky zrušená',
    receiverName,
    [
      isClient
        ? `Vaša objednávka ${label}(číslo objednávky: <strong>${orderId}</strong>) bola automaticky zrušená, pretože platba nebola prijatá do ${deadline}.`
        : `Objednávka ${label}(číslo objednávky: <strong>${orderId}</strong>) bola automaticky zrušená, pretože klient neuhradil platbu do ${deadline}.`,
    ],
    `Dôvod zrušenia: platba nebola prijatá do ${deadline}.`,
    buttonUrl,
  );

  await sendEmail(sentTo, `Objednávka ${orderId} bola automaticky zrušená`, emailBody);
};

// Order automatically marked as delivered 168 hours (7 days) after the delivery request
const sendOrderAutoDeliveredEmail = async ({
  sentTo,
  receiverName,
  recipientRole,
  orderId,
  title,
  kind = 'event',
}: {
  sentTo: string;
  receiverName: string;
  recipientRole: AutoOrderRecipientRole;
  orderId: string;
  title?: string;
  kind?: 'event' | 'gear';
}): Promise<void> => {
  const label = title ? `<strong>„${title}“</strong> ` : '';
  const isClient = recipientRole === 'client';

  const buttonUrl =
    kind === 'gear'
      ? isClient
        ? `${clientUrl}/dashboard/my-account/gear-order?tab=delivered`
        : `${clientUrl}/dashboard/professional/gear-purchases?tab=delivered`
      : isClient
        ? `${clientUrl}/dashboard/my-account/orders?tab=delivered`
        : `${clientUrl}/dashboard/professional/event-orders?tab=delivered`;

  const emailBody = isClient
    ? autoOrderEmailLayout(
        'Objednávka bola automaticky označená ako doručená',
        receiverName,
        [
          `Objednávka ${label}(číslo objednávky: <strong>${orderId}</strong>) bola automaticky označená ako doručená, pretože ste ju nepotvrdili do 7 dní (168 hodín) od jej odovzdania.`,
        ],
        'Objednávka bola automaticky doručená.',
        buttonUrl,
      )
    : autoOrderEmailLayout(
        'Objednávka bola automaticky označená ako doručená',
        receiverName,
        [
          `Objednávka ${label}(číslo objednávky: <strong>${orderId}</strong>) bola automaticky označená ako doručená, pretože klient ju nepotvrdil do 7 dní (168 hodín).`,
        ],
        'Platba vám bude uvoľnená do 15 kalendárnych dní.',
        buttonUrl,
      );

  await sendEmail(sentTo, `Objednávka ${orderId} bola automaticky doručená`, emailBody);
};

const sendWorkshopPayoutCompletedEmail = async ({
  sentTo,
  receiverName,
  orderId,
  workshopTitle,
  amount,
  currency = 'EUR',
}: {
  sentTo: string;
  receiverName: string;
  orderId: string;
  workshopTitle?: string;
  amount?: number;
  currency?: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Platba bola spracovaná ✅</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>
        
        <p>
          Platba za kurz${workshopTitle ? ` <strong>„${workshopTitle}“</strong>` : ''} (číslo objednávky: <strong>${orderId}</strong>)
          bola spracovaná a naším tímom označená ako dokončená.
        </p>

        <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          ${amount !== undefined
            ? `<strong>Suma na vyplatenie:</strong> ${amount.toFixed(2)} ${currency}`
            : 'Vyplatenie peňazí za tento kurz bolo potvrdené.'}
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>
        ${policiesSection()}
        ${regardsSection()}
      </div>
      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Platba spracovaná – objednávka ${orderId}`, emailBody);
};

const sendGearDeliveryRequestEmail = async ({
  sentTo,
  receiverName,
  receiverRole,
  senderName,
  itemName,
}: {
  sentTo: string;
  receiverName: string;
  receiverRole?: string;
  senderName: string;
  itemName?: string;
}): Promise<void> => {
  const isProfessional = ['photographer', 'videographer', 'both'].includes(receiverRole || '');
  const confirmPath = isProfessional
    ? '/dashboard/professional/gear-purchases?tab=toConfirm'
    : '/dashboard/my-account/gear-order?tab=toConfirm';

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Žiadosť o potvrdenie prevzatia</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>

        <p>
          Predajca <strong>${senderName}</strong> označil Vašu objednávku ${itemName ? ` <strong>"${itemName}"</strong>` : ''}  ako odoslanú. Po jej prevzatí, prosím, potvrďte doručenie.
        </p>

        <div style="background-color: #fdf0ec; border-left: 4px solid ${primaryColor}; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          <strong>Skontrolujte doručený tovar:</strong> Na potvrdenie prevzatia vo svojom účte máte 7 dní. Ak prevzatie nepotvrdíte, po uplynutí tejto lehoty sa potvrdí automaticky.
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}${confirmPath}" style="display: inline-block; padding: 12px 22px; background-color: ${primaryColor}; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 14px; font-weight: bold;">Potvrdiť prevzatie</a>
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>

        ${policiesSection()}

        ${regardsSection()}
        
      </div>
      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, 'Potvrďte prevzatie objednávky z bazára', emailBody);
};

const sendGearDeliveryAcceptedEmail = async ({
  sentTo,
  receiverName,
  clientName,
  itemName,
}: {
  sentTo: string;
  receiverName: string;
  clientName: string;
  itemName?: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Prevzatie potvrdené ✅</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>

        <p>
          Dobrá správa! <strong>${clientName}</strong> potvrdil(a) prevzatie príslušenstva z objednávky${itemName ? ` „${itemName}“` : ''}.
        </p>

        <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          <strong>Objednávka bola úspešne dokončená!</strong>
          <p style="margin: 10px 0 0; font-weight: bold;">
            Peniaze budú pripísané na účet do 15 kalendárnych dní.
          </p>
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/gear-order" style="display: inline-block; padding: 12px 22px; background-color: ${primaryColor}; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 14px; font-weight: bold;">Zobraziť objednávku</a>
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>
        ${policiesSection()}
        ${regardsSection()}
      </div>
      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, 'Prevzatie príslušenstva bolo potvrdené', emailBody);
};

const sendGearDeliveryDeclinedEmail = async ({
  sentTo,
  receiverName,
  clientName,
  itemName,
  reason,
}: {
  sentTo: string;
  receiverName: string;
  clientName: string;
  itemName?: string;
  reason?: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Prevzatie odmietnuté</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>
        <p>
          <strong>${clientName}</strong> odmietol/odmietla potvrdiť prevzatie príslušenstva z objednávky${itemName ? ` „${itemName}“` : ''}.
        </p>
        <div style="background-color: #fff3f3; border-left: 4px solid #e53935; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          <strong>Dôvod:</strong> ${reason || 'Dôvod nebol uvedený.'}
        </div>
        <p style="font-size: 14px; color: #555;">
          Skontrolujte podrobnosti a po vyriešení problému znova odošlite žiadosť o potvrdenie prevzatia.
        </p>
        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/gear-orders" style="display: inline-block; padding: 12px 22px; background-color: ${primaryColor}; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 14px; font-weight: bold;">Zobraziť objednávku</a>
        </div>
        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>
        ${policiesSection()}
        ${regardsSection()}
      </div>
      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, 'Prevzatie príslušenstva bolo odmietnuté', emailBody);
};

const sendGearOrderCancelledEmail = async ({
  sentTo,
  receiverName,
  cancelledByName,
  itemName,
  reason,
}: {
  sentTo: string;
  receiverName: string;
  cancelledByName: string;
  itemName?: string;
  reason?: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Objednávka z bazára bola zrušená</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>
        <p>
          Je nám ľúto, ale Vaša objednávka z bazára${itemName ? ` „${itemName}“` : ''} bola zrušená používateľom <strong>${cancelledByName}</strong>.
        </p>
        <div style="background-color: #fff3f3; border-left: 4px solid #e53935; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          <strong>Dôvod:</strong> ${reason || 'Dôvod nebol uvedený.'}
        </div>
        <p style="font-size: 14px; color: #555;">
          Ak už bola objednávka zaplatená, náš tím preverí prípadné vrátenie platby.
        </p>
        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/my-account/gear-order?tab=cancelled" style="display: inline-block; padding: 12px 22px; background-color: ${primaryColor}; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 14px; font-weight: bold;">Zobraziť objednávky</a>
        </div>
        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>
        ${policiesSection()}
        ${regardsSection()}
      </div>
      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, 'Vaša objednávka z bazára bola zrušená', emailBody);
};

const sendGearOrderSoldEmail = async ({
  sentTo,
  receiverName,
  clientName,
  items,
}: {
  sentTo: string;
  receiverName: string;
  clientName: string;
  items: { orderId: string; itemName: string; price: number }[];
}): Promise<void> => {
  const itemRows = items.map((i) => `
    <tr>
      <td style="padding:6px 0;color:#333;">${i.itemName}</td>
      <td style="padding:6px 0;color:#777;text-align:center;">${i.orderId}</td>
      <td style="padding:6px 0;text-align:right;font-weight:bold;">${i.price.toFixed(2)} EUR</td>
    </tr>`).join('');

  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;" />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">Nová objednávka v bazári! 🎉</h1>
      </div>
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>
        <p>
          Máme dobrú správu! <strong>${clientName}</strong> si práve kúpil ${items.length > 1 ? 'nasledujúce príslušenstvo' : 'vaše príslušenstvo'} z vášho bazára.
        </p>

        <p>Tovar pošlite kupujúcemu najneskôr do 7 kalendárnych dní. </p>

        <table style="width:100%;border-collapse:collapse;font-size:14px;margin:20px 0;">
          <thead>
            <tr style="background-color:#f5f5f5;">
              <th style="padding:8px;text-align:left;font-size:12px;color:#555;border-bottom:2px solid #e0e0e0;">Produkt</th>
              <th style="padding:8px;text-align:center;font-size:12px;color:#555;border-bottom:2px solid #e0e0e0;">Číslo objednávky</th>
              <th style="padding:8px;text-align:right;font-size:12px;color:#555;border-bottom:2px solid #e0e0e0;">Cena</th>
            </tr>
          </thead>
          <tbody>
            ${itemRows}
          </tbody>
        </table>
        <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #555;">
          Pripravte zakúpené príslušenstvo na odoslanie. Po odoslaní aktualizujte stav objednávky vo svojom účte.
        </div>
        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/gear-order" style="display: inline-block; padding: 12px 22px; background-color: ${primaryColor}; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 14px; font-weight: bold;">Zobraziť objednávku</a>
        </div>
        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">${supportEmail}</a>.
        </p>
        ${policiesSection()}
        ${regardsSection()}
      </div>
      ${emailFooter()}
    </div>
  `;

  const subject = items.length > 1
    ? `Nová objednávka – predané ${items.length} produkty!`
    : `Nová objednávka – predané "${items[0]?.itemName || 'Gear Item'}" produkty!`;

  await sendEmail(sentTo, subject, emailBody);
};

const sendWorkshopDeclinedEmail = async ({
  sentTo,
  receiverName,
  workshopTitle,
  reason,
}: {
  sentTo: string;
  receiverName: string;
  workshopTitle: string;
  reason: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Kurz nebol schválený
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>

        <p>
          Je nám ľúto, ale Váš kurz
          <strong>"${workshopTitle}"</strong> nebol schválený na zverejnenie na FRAFOL.
        </p>

        <div style="
          background-color: #fdf0ec;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          <strong>Dôvod:</strong> ${reason}
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak si myslíte, že došlo k omylu, alebo máte akékoľvek otázky, kontaktujte nás na adrese
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">
            ${supportEmail}
          </a>.
        </p>

        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Kurz nebol schválený: "${workshopTitle}"`, emailBody);
};

const sendWorkshopApprovedEmail = async ({
  sentTo,
  receiverName,
  workshopTitle,
}: {
  sentTo: string;
  receiverName: string;
  workshopTitle: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Kurz bol schválený!
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>

        <p>
          Váš kurz <strong>"${workshopTitle}"</strong> bol schválený a zverejnený na Frafol.
        </p>

        <div style="
          background-color: #f0fdf4;
          border-left: 4px solid #16a34a;
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          Kurz je teraz viditeľný pre účastníkov a môžu sa naň prihlasovať.
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/workshop?tab=approved" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Zobraziť kurz
          </a>
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">
            ${supportEmail}
          </a>.
        </p>

        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Kurz schválený: "${workshopTitle}"`, emailBody);
};

// Clean HH:mm from a time that may arrive as a full ISO datetime
const formatEmailTime = (time?: string): string => {
  if (!time) return '';
  if (!time.includes('T')) return time;
  const m = moment.tz(time, 'Europe/Bratislava');
  return m.isValid() ? m.format('HH:mm') : time;
};

const sendWorkshopNewParticipantEmail = async ({
  sentTo,
  receiverName,
  participantName,
  workshopTitle,
  workshopDate,
  workshopTime,
}: {
  sentTo: string;
  receiverName: string;
  participantName: string;
  workshopTitle: string;
  workshopDate?: string;
  workshopTime?: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Máte nového účastníka kurzu! 🎉
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>

        <p>
          Máme dobrú správu! <strong>${participantName}</strong> sa práve prihlásil na Váš kurz
          <strong>"${workshopTitle}"</strong>.
        </p>

        <div style="
          background-color: #f0fdf4;
          border-left: 4px solid #16a34a;
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          ${workshopDate ? `<strong>Dátum a čas kurzu: </strong> ${workshopDate}${formatEmailTime(workshopTime) ? ` o ${formatEmailTime(workshopTime)}` : ''}` : 'Payment has been received and the seat is now confirmed.'}
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/workshop" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Zobraziť kurz
          </a>
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak máte akékoľvek otázky, kontaktujte nás na 
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">
            ${supportEmail}
          </a>.
        </p>

        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Nový účastník "${workshopTitle}"`, emailBody);
};

const sendPackageApprovedEmail = async ({
  sentTo,
  receiverName,
  packageTitle,
}: {
  sentTo: string;
  receiverName: string;
  packageTitle: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Balík bol schválený
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň, <strong>${receiverName}</strong>,</p>

        <p>
          váš balík <strong>"${packageTitle}"</strong> bol schválený naším tímom a je teraz zverejnený na Frafole.
        </p>

        <div style="
          background-color: #f0fdf4;
          border-left: 4px solid #16a34a;
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          Balík je viditeľný pre zákazníkov a pripravený na prijímanie rezervácií.
        </div>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${clientUrl}/dashboard/professional/packages" style="
            display: inline-block;
            padding: 12px 22px;
            background-color: ${primaryColor};
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-size: 14px;
            font-weight: bold;
          ">
            Zobraziť balík
          </a>
        </div>

        ${supportEmailSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Váš balík "${packageTitle}" bol schválený`, emailBody);
};

const sendPackageDeclinedEmail = async ({
  sentTo,
  receiverName,
  packageTitle,
  reason,
}: {
  sentTo: string;
  receiverName: string;
  packageTitle: string;
  reason: string;
}): Promise<void> => {
  const emailBody = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden; background-color: #ffffff;">

      <!-- Header -->
      <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
        <img
          src="${logoUrl}"
          alt="Frafol Logo"
          style="max-width: 150px; height: auto; display: block; margin: 0 auto 12px;"
        />
        <h1 style="color: #ffffff; margin: 0; font-size: 22px;">
          Balík zamietnutý
        </h1>
      </div>

      <!-- Body -->
      <div style="padding: 24px; color: #333333;">
        <p>Dobrý deň,  <strong>${receiverName}</strong>,</p>

        <p>
          Váš kurz 
          <strong>"${packageTitle}"</strong> nebol schválený.
        </p>

        <div style="
          background-color: #fdf0ec;
          border-left: 4px solid ${primaryColor};
          padding: 14px 18px;
          border-radius: 4px;
          margin: 20px 0;
          font-size: 14px;
          color: #555;
        ">
          <strong></strong> ${reason}
        </div>

        <p style="font-size: 14px; color: #555;">
          Ak si myslíte, že došlo k omylu, alebo máte akékoľvek otázky, kontaktujte nás na
          <a href="mailto:${supportEmail}" style="color: ${primaryColor}; text-decoration: none;">
            ${supportEmail}
          </a>.
        </p>

        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Balík zamietnutý: "${packageTitle}"`, emailBody);
};

// ─────────────────────────────────────────────
// INVOICE EMAILS
// ─────────────────────────────────────────────

interface EventOrderInvoiceParams {
  sentTo: string;
  customerName: string;
  recipientName?: string;
  orderId: string;
  orderType: 'direct' | 'custom';
  title: string;
  serviceType: string;
  packageName?: string;
  eventDate: string;
  eventTime?: string;
  location?: string;
  price: number;
  serviceFee: number;
  vatAmount?: number;
  couponCode?: string;
  couponDiscount?: number;
  totalPrice: number;
  transactionId: string;
  paymentMethod: string;
  paymentDate: string;
  streetAddress?: string;
  town?: string;
  zipCode?: string;
  country?: string;
  isRegisterAsCompany?: boolean;
  companyName?: string;
  ICO?: string;
  DIC?: string;
  IC_DPH?: string;
  serviceProviderName?: string;
  invoiceType?: 'payment' | 'completed';
  invoiceUrl: string;
  billInfoShow: boolean;
}

const sendEventOrderInvoiceEmail = async (params: EventOrderInvoiceParams): Promise<void> => {
  const {
    sentTo, customerName, recipientName, orderId, orderType, title, serviceType, packageName,
    eventDate, eventTime, location, price, serviceFee, vatAmount = 0,
    couponCode, couponDiscount = 0, totalPrice, transactionId, paymentMethod,
    paymentDate, streetAddress, town, zipCode, country, isRegisterAsCompany,
    companyName, ICO, DIC, IC_DPH, serviceProviderName, invoiceType = 'payment',invoiceUrl, billInfoShow
  } = params;

  const isCompleted = invoiceType === 'completed';
  const headerTitle = isCompleted ? 'Objednávka bola úspešne dokončená ✅' : 'Potvrdenie platby a faktúra';
  const introText = isCompleted
    ? 'Vaša objednávka bola úspešne dokončená. Nižšie nájdete faktúru k objednávke.'
    : 'Vaša platba bola úspešne spracovaná. Faktúru si môžete stiahnuť po otvorení objednávky kliknutím na tlačidlo nižšie.';
  const emailSubject = isCompleted
    ? `Objednávka dokončená – faktúra ${orderId} | Frafol`
    : `Faktúra – Objednávka ${orderId} | Frafol`;

  const serviceTypeLabel = getServiceTypeLabel(serviceType);

  // eventTime may arrive as a full ISO datetime — show only a clean HH:mm
  const formattedTime = (() => {
    if (!eventTime) return '';
    if (!eventTime.includes('T')) return eventTime;
    const m = moment.tz(eventTime, 'Europe/Bratislava');
    return m.isValid() ? m.format('HH:mm') : eventTime;
  })();

  // Full billing address: street, "zip town", country
  const addressText = [
    streetAddress,
    [zipCode, town].filter(Boolean).join(' '),
    country,
  ].filter(Boolean).join(', ');

  const orderLabel = orderType === 'direct'
    ? `Balík ${packageName ? ` – ${packageName}` : ''}`
    : `Formulár ${serviceTypeLabel}`;

  const billingRows = isRegisterAsCompany ? `
    <tr><td style="padding:4px 8px;color:#777;font-size:13px;">Spoločnosť</td><td style="padding:4px 8px;font-size:13px;">${companyName || ''}</td></tr>
    ${ICO ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">IČO </td><td style="padding:4px 8px;font-size:13px;">${ICO}</td></tr>` : ''}
    ${DIC ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">DIČ </td><td style="padding:4px 8px;font-size:13px;">${DIC}</td></tr>` : ''}
    ${IC_DPH ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">IČ DPH</td><td style="padding:4px 8px;font-size:13px;">${IC_DPH}</td></tr>` : ''}
  ` : '';

  const emailBody = `
    <div style="font-family:Arial,sans-serif;max-width:650px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;background-color:#ffffff;">

      <div style="background-color:${primaryColor};text-align:center;padding:24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width:150px;display:block;margin:0 auto 12px;" />
        <h1 style="color:#ffffff;margin:0;font-size:22px;">${headerTitle}</h1>
      </div>

      <div style="padding:28px;color:#333;">
        <p style="margin-bottom: 20px;">Dobrý deň,  <strong>${recipientName || customerName}</strong>,</p>

        <p>${introText}</p>

        <!-- Invoice Header -->
        <table style="width:100%;border-collapse:collapse;margin:20px 0;font-size:13px;">
          <tr>
            <td style="padding:4px 0;color:#777;">Číslo objednávky</td>
            <td style="padding:4px 0;text-align:right;font-weight:bold;">${orderId}</td>
          </tr>
          <tr>
            <td style="padding:4px 0;color:#777;">ID transakcie</td>
            <td style="padding:4px 0;text-align:right;">${transactionId}</td>
          </tr>
          <tr>
            <td style="padding:4px 0;color:#777;">Dátum platby</td>
            <td style="padding:4px 0;text-align:right;">${paymentDate}</td>
          </tr>
          <tr>
            <td style="padding:4px 0;color:#777;">Spôsob platby</td>
            <td style="padding:4px 0;text-align:right;text-transform:capitalize;">${paymentMethod}</td>
          </tr>
        </table>

        <hr style="border:none;border-top:1px solid #e0e0e0;margin:20px 0;" />

        ${billInfoShow ? `
        <!-- Billing Info -->
        <p style="font-weight:bold;font-size:14px;margin-bottom:8px;">Fakturačné údaje</p>
        <table style="width:100%;border-collapse:collapse;">
          <tr><td style="padding:4px 8px;color:#777;font-size:13px;">Meno</td><td style="padding:4px 8px;font-size:13px;">${customerName}</td></tr>
          ${addressText ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">Adresa</td><td style="padding:4px 8px;font-size:13px;">${addressText}</td></tr>` : ''}
          ${billingRows}
        </table>

        <hr style="border:none;border-top:1px solid #e0e0e0;margin:20px 0;" />
        ` : ''}

        <!-- Order Details -->
        <p style="font-weight:bold;font-size:14px;margin-bottom:8px;">Detaily objednávky</p>
        <div style="background-color:#fdf0ec;border:1px solid ${primaryColor};border-radius:6px;padding:16px;margin-bottom:20px;">
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <tr>
              <td style="padding:5px 0;color:#777;">Typ objednávky</td>
              <td style="padding:5px 0;text-align:right;font-weight:bold;">${orderLabel}</td>
            </tr>
            <tr>
              <td style="padding:5px 0;color:#777;">Názov</td>
              <td style="padding:5px 0;text-align:right;font-weight:bold;">${title}</td>
            </tr>
            <tr>
              <td style="padding:5px 0;color:#777;">Typ služby</td>
              <td style="padding:5px 0;text-align:right;">${serviceTypeLabel}</td>
            </tr>
            ${serviceProviderName ? `<tr><td style="padding:5px 0;color:#777;">Poskytovateľ služby</td><td style="padding:5px 0;text-align:right;">${serviceProviderName}</td></tr>` : ''}
            <tr>
              <td style="padding:5px 0;color:#777;">Dátum fotenia/natáčania</td>
              <td style="padding:5px 0;text-align:right;">${eventDate}${formattedTime ? ' o ' + formattedTime : ''}</td>
            </tr>
            ${location ? `<tr><td style="padding:5px 0;color:#777;">Miesto</td><td style="padding:5px 0;text-align:right;">${location}</td></tr>` : ''}
          </table>
        </div>

        <!-- Price Breakdown -->
        <p style="font-weight:bold;font-size:14px;margin-bottom:8px;">Rozpis ceny</p>
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          <tr>
            <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;color:#555;">Základná cena</td>
            <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;">${price.toFixed(2)} EUR</td>
          </tr>
          ${serviceFee > 0 ? `<tr><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;color:#555;">Servisný poplatok</td><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;">${serviceFee.toFixed(2)} EUR</td></tr>` : ''}
          ${vatAmount > 0 ? `<tr><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;color:#555;">DPH</td><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;">${vatAmount.toFixed(2)} EUR</td></tr>` : ''}
          ${couponDiscount > 0 ? `<tr><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;color:#2e7d32;">Zľava z kupónu${couponCode ? ' (' + couponCode + ')' : ''}</td><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;color:#2e7d32;">-${couponDiscount.toFixed(2)} EUR</td></tr>` : ''}
          <tr>
            <td style="padding:10px 0;font-weight:bold;font-size:16px;color:${primaryColor};">Celková cena vrátane servisného poplatku</td>
            <td style="padding:10px 0;font-weight:bold;font-size:16px;text-align:right;color:${primaryColor};">${totalPrice.toFixed(2)} EUR</td>
          </tr>
        </table>


        <div style="text-align:center;margin:28px 0;">
          <a
            href="${invoiceUrl}"
            target="_blank"
            rel="noopener noreferrer"
            style="
              display:inline-block;
              background-color:${primaryColor};
              color:#ffffff;
              text-decoration:none;
              padding:12px 24px;
              border-radius:6px;
              font-size:14px;
              font-weight:bold;
            "
          >
            Zobraziť faktúru
          </a>
        </div>


        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, emailSubject, emailBody);
};

interface WorkshopInvoiceParams {
  sentTo: string;
  customerName: string;
  workshopTitle: string;
  workshopDate: string;
  workshopTime: string;
  location?: string;
  locationType?: string;
  basePrice: number;
  vatPercent?: number;
  vatAmount: number;
  totalPrice: number;
  orderId: string;
  transactionId: string;
  paymentDate: string;
  streetAddress?: string;
  town?: string;
  country?: string;
  isRegisterAsCompany?: boolean;
  companyName?: string;
  ICO?: string;
  DIC?: string;
  IC_DPH?: string;
  instructorName?: string;
  invoiceUrl?: string;
  invoiceType?: 'payment' | 'completed';
}

const sendWorkshopInvoiceEmail = async (params: WorkshopInvoiceParams): Promise<void> => {
  const {
    sentTo, customerName, workshopTitle, workshopDate, workshopTime,
    location, locationType, basePrice, vatPercent = 0, vatAmount, totalPrice,
    orderId, transactionId, paymentDate, streetAddress, town, country,
    isRegisterAsCompany, companyName, ICO, DIC, IC_DPH, instructorName,
    invoiceUrl = `${clientUrl}/dashboard/my-account/my-workshop`,
    invoiceType = 'payment'
  } = params;

  const isCompleted = invoiceType === 'completed';
  const headerTitle = isCompleted ? 'Kurz bol úspešne dokončený ✅' : 'Faktúra za prihlásenie na kurz';
  const introText = isCompleted
    ? `Váš kurz <strong>„${workshopTitle}“</strong> bol úspešne ukončený. Ďakujeme za vašu účasť! Záverečnú faktúru si môžete stiahnuť po otvorení objednávky kliknutím na tlačidlo nižšie.`
    : 'Vaša platba bola úspešne spracovaná. Faktúru si môžete stiahnuť po otvorení objednávky kliknutím na tlačidlo nižšie.';
  const emailSubject = isCompleted
    ? `Kurz dokončený – záverečná faktúra – ${workshopTitle} | Frafol`
    : `Faktúra za kurz – ${workshopTitle} | Frafol`;

  const billingRows = isRegisterAsCompany ? `
    <tr><td style="padding:4px 8px;color:#777;font-size:13px;">Spoločnosť</td><td style="padding:4px 8px;font-size:13px;">${companyName || ''}</td></tr>
    ${ICO ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">IČO</td><td style="padding:4px 8px;font-size:13px;">${ICO}</td></tr>` : ''}
    ${DIC ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">DIČ</td><td style="padding:4px 8px;font-size:13px;">${DIC}</td></tr>` : ''}
    ${IC_DPH ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">IČ DPH</td><td style="padding:4px 8px;font-size:13px;">${IC_DPH}</td></tr>` : ''}
  ` : '';

  const completedBanner = isCompleted ? `
    <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 14px 18px; border-radius: 4px; margin: 20px 0; font-size: 14px; color: #166534; font-weight: bold;">
      Kurz bol úspešne ukončený. Ďakujeme za vašu účasť!
    </div>
  ` : '';

  const emailBody = `
    <div style="font-family:Arial,sans-serif;max-width:650px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;background-color:#ffffff;">

      <div style="background-color:${primaryColor};text-align:center;padding:24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width:150px;display:block;margin:0 auto 12px;" />
        <h1 style="color:#ffffff;margin:0;font-size:22px;">${headerTitle}</h1>
      </div>

      <div style="padding:28px;color:#333;">

        <p>Dobrý deň,  <strong>${customerName}</strong>,</p>

        <p>${introText}</p>

        ${completedBanner}

        <table style="width:100%;border-collapse:collapse;margin:20px 0;font-size:13px;">
          <tr>
            <td style="padding:4px 0;color:#777;">ID objednávky</td>
            <td style="padding:4px 0;text-align:right;font-weight:bold;">${orderId}</td>
          </tr>
          <tr>
            <td style="padding:4px 0;color:#777;">ID transakcie</td>
            <td style="padding:4px 0;text-align:right;">${transactionId}</td>
          </tr>
          <tr>
            <td style="padding:4px 0;color:#777;">Dátum platby</td>
            <td style="padding:4px 0;text-align:right;">${paymentDate}</td>
          </tr>
        </table>

        <hr style="border:none;border-top:1px solid #e0e0e0;margin:20px 0;" />

        <p style="font-weight:bold;font-size:14px;margin-bottom:8px;">Fakturačné údaje</p>
        <table style="width:100%;border-collapse:collapse;">
          <tr><td style="padding:4px 8px;color:#777;font-size:13px;">Meno a priezvisko</td><td style="padding:4px 8px;font-size:13px;">${customerName}</td></tr>
          ${streetAddress ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">Adresa</td><td style="padding:4px 8px;font-size:13px;">${streetAddress}${town ? ', ' + town : ''}${country ? ', ' + country : ''}</td></tr>` : ''}
          ${billingRows}
        </table>

        <hr style="border:none;border-top:1px solid #e0e0e0;margin:20px 0;" />

        <p style="font-weight:bold;font-size:14px;margin-bottom:8px;">Podrobnosti o workshope</p>
        <div style="background-color:#fdf0ec;border:1px solid ${primaryColor};border-radius:6px;padding:16px;margin-bottom:20px;">
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <tr>
              <td style="padding:5px 0;color:#777;">Kurz</td>
              <td style="padding:5px 0;text-align:right;font-weight:bold;">${workshopTitle}</td>
            </tr>
            ${instructorName ? `<tr><td style="padding:5px 0;color:#777;">Lektor</td><td style="padding:5px 0;text-align:right;">${instructorName}</td></tr>` : ''}
            <tr>
              <td style="padding:5px 0;color:#777;">Dátum a čas</td>
              <td style="padding:5px 0;text-align:right;">${[workshopDate, formatWorkshopTime(workshopTime)].filter(Boolean).join(' o ')}</td>
            </tr>
            <tr>
              <td style="padding:5px 0;color:#777;">Formát</td>
              <td style="padding:5px 0;text-align:right;text-transform:capitalize;">${locationType || 'Osobne'}</td>
            </tr>
            ${location ? `<tr><td style="padding:5px 0;color:#777;">Miesto / odkaz</td><td style="padding:5px 0;text-align:right;">${location}</td></tr>` : ''}
          </table>
        </div>

        <p style="font-weight:bold;font-size:14px;margin-bottom:8px;">Rozpis ceny</p>
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          <tr>
            <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;color:#555;">Základná cena</td>
            <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;">${basePrice.toFixed(2)} EUR</td>
          </tr>
           ${vatAmount > 0 ? `
             <tr>
                <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;color:#555;">
                  DPH${vatPercent > 0 ? ' (' + vatPercent + '%)' : ''}
                </td>
                <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;">
                ${vatAmount.toFixed(2)} EUR
                </td>
              </tr>` 
              : ''
            }
          <tr>
            <td style="padding:10px 0;font-weight:bold;font-size:16px;color:${primaryColor};">Celková cena vrátane servisného poplatku</td>
            <td style="padding:10px 0;font-weight:bold;font-size:16px;text-align:right;color:${primaryColor};">${totalPrice.toFixed(2)} EUR</td>
          </tr>
        </table>

        <div style="text-align:center;margin:28px 0;">
          <a
            href="${invoiceUrl}"
            target="_blank"
            rel="noopener noreferrer"
            style="
              display:inline-block;
              background-color:${primaryColor};
              color:#ffffff;
              text-decoration:none;
              padding:12px 24px;
              border-radius:6px;
              font-size:14px;
              font-weight:bold;
            "
          >
            Zobraziť faktúru
          </a>
        </div>

        ${policiesSection()}

        <p style="margin-top:24px;font-size:14px;">
          Máte otázky? Kontaktujte nás na <a href="mailto:${supportEmail}" style="color:${primaryColor};text-decoration:none;">${supportEmail}</a>.
        </p>

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, emailSubject, emailBody);
};

export interface WorkshopProfessionalParticipantItem {
  name: string;
  orderId: string;
  amount: number;
}

export interface WorkshopProfessionalFinalInvoiceParams {
  sentTo: string;
  professionalName: string;
  workshopTitle: string;
  workshopDate: string;
  workshopTime: string;
  location?: string;
  locationType?: string;
  totalParticipants: number;
  totalEarnings: number;
  totalRevenue?: number;
  basePrice?: number;
  currency?: string;
  participants?: WorkshopProfessionalParticipantItem[];
  streetAddress?: string;
  town?: string;
  country?: string;
  isRegisterAsCompany?: boolean;
  companyName?: string;
  ICO?: string;
  DIC?: string;
  IC_DPH?: string;
  invoiceUrl?: string;
}

const sendWorkshopProfessionalFinalInvoiceEmail = async (
  params: WorkshopProfessionalFinalInvoiceParams,
): Promise<void> => {
  const {
    sentTo, professionalName, workshopTitle, workshopDate, workshopTime,
    location, locationType, totalParticipants, totalEarnings, totalRevenue,
    basePrice, currency = 'EUR', participants = [], streetAddress, town, country,
    isRegisterAsCompany, companyName, ICO, DIC, IC_DPH,
    invoiceUrl = `${clientUrl}/dashboard/professional/workshop`,
  } = params;

  const billingRows = isRegisterAsCompany ? `
    <tr><td style="padding:4px 8px;color:#777;font-size:13px;">Spoločnosť</td><td style="padding:4px 8px;font-size:13px;">${companyName || ''}</td></tr>
    ${ICO ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">IČO</td><td style="padding:4px 8px;font-size:13px;">${ICO}</td></tr>` : ''}
    ${DIC ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">DIČ</td><td style="padding:4px 8px;font-size:13px;">${DIC}</td></tr>` : ''}
    ${IC_DPH ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">IČ DPH</td><td style="padding:4px 8px;font-size:13px;">${IC_DPH}</td></tr>` : ''}
  ` : '';

  const participantRows = participants.length
    ? participants.map(
        (p) => `
          <tr style="border-bottom:1px solid #f0f0f0;">
            <td style="padding:6px 4px;font-size:13px;">${p.name || 'Účastník'}</td>
            <td style="padding:6px 4px;font-size:13px;font-family:monospace;">${p.orderId}</td>
            <td style="padding:6px 4px;text-align:right;font-size:13px;font-weight:bold;">${p.amount.toFixed(2)} ${currency}</td>
          </tr>
        `,
      ).join('')
    : `<tr><td colspan="3" style="padding:8px 4px;color:#777;font-size:13px;">Žiadni účastníci</td></tr>`;

  const emailBody = `
    <div style="font-family:Arial,sans-serif;max-width:650px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;background-color:#ffffff;">

      <div style="background-color:${primaryColor};text-align:center;padding:24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width:150px;display:block;margin:0 auto 12px;" />
        <h1 style="color:#ffffff;margin:0;font-size:22px;">Kurz bol úspešne dokončený ✅</h1>
      </div>

      <div style="padding:28px;color:#333;">

        <p>Dobrý deň, <strong>${professionalName}</strong>,</p>

        <p>
          váš kurz <strong>„${workshopTitle}“</strong> bol úspešne ukončený. Ďakujeme za skvelú organizáciu a realizáciu kurzu! Záverečnú faktúru a vyúčtovanie platby si môžete stiahnuť po otvorení objednávky kliknutím na tlačidlo nižšie.
        </p>

        <!-- 💰 15-day payout notice box -->
        <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 16px 20px; border-radius: 6px; margin: 22px 0; font-size: 14px; color: #333333;">
          <p style="margin: 0 0 6px 0; font-weight: bold; color: #166534; font-size: 16px;">
            Informácia o vyplatení peňazí
          </p>
          <p style="margin: 0; font-size: 14px; color: #15803d; line-height: 1.5;">
            Peniaze Vám budú odoslané na bankový účet <strong>do 15 kalendárnych dní</strong>.
          </p>

          <div style="margin-top: 12px; padding-top: 10px; border-top: 1px dashed #bbf7d0; font-size: 15px; font-weight: bold; color: #166534;">
            Suma na vyplatenie: ${totalEarnings.toFixed(2)} ${currency}
          </div>
        </div>

        <p style="font-weight:bold;font-size:14px;margin-bottom:8px;">Podrobnosti o kurze</p>
        <div style="background-color:#fdf0ec;border:1px solid ${primaryColor};border-radius:6px;padding:16px;margin-bottom:20px;">
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <tr>
              <td style="padding:5px 0;color:#777;">Kurz</td>
              <td style="padding:5px 0;text-align:right;font-weight:bold;">${workshopTitle}</td>
            </tr>
            <tr>
              <td style="padding:5px 0;color:#777;">Dátum a čas</td>
              <td style="padding:5px 0;text-align:right;">${[workshopDate, formatWorkshopTime(workshopTime)].filter(Boolean).join(' o ')}</td>
            </tr>
            <tr>
              <td style="padding:5px 0;color:#777;">Formát</td>
              <td style="padding:5px 0;text-align:right;text-transform:capitalize;">${locationType || 'Osobne'}</td>
            </tr>
            ${location ? `<tr><td style="padding:5px 0;color:#777;">Miesto / odkaz</td><td style="padding:5px 0;text-align:right;">${location}</td></tr>` : ''}
            <tr>
              <td style="padding:5px 0;color:#777;">Počet účastníkov</td>
              <td style="padding:5px 0;text-align:right;font-weight:bold;">${totalParticipants}</td>
            </tr>
          </table>
        </div>

        ${streetAddress || isRegisterAsCompany ? `
        <p style="font-weight:bold;font-size:14px;margin-bottom:8px;">Fakturačné údaje lektora</p>
        <table style="width:100%;border-collapse:collapse;margin-bottom:20px;">
          <tr><td style="padding:4px 8px;color:#777;font-size:13px;">Meno</td><td style="padding:4px 8px;font-size:13px;">${professionalName}</td></tr>
          ${streetAddress ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">Adresa</td><td style="padding:4px 8px;font-size:13px;">${streetAddress}${town ? ', ' + town : ''}${country ? ', ' + country : ''}</td></tr>` : ''}
          ${billingRows}
        </table>
        <hr style="border:none;border-top:1px solid #e0e0e0;margin:20px 0;" />
        ` : ''}

        ${participants.length ? `
        <p style="font-weight:bold;font-size:14px;margin-bottom:8px;">Zoznam prihlásených účastníkov</p>
        <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px;">
          <thead>
            <tr style="border-bottom:2px solid #e0e0e0;text-align:left;color:#777;">
              <th style="padding:6px 4px;">Meno účastníka</th>
              <th style="padding:6px 4px;">ID objednávky</th>
              <th style="padding:6px 4px;text-align:right;">Platba</th>
            </tr>
          </thead>
          <tbody>
            ${participantRows}
          </tbody>
        </table>
        ` : ''}

        <p style="font-weight:bold;font-size:14px;margin-bottom:8px;">Zhrnutie vyúčtovania</p>
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          ${basePrice !== undefined ? `<tr><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;color:#555;">Základná cena za účastníka</td><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;">${basePrice.toFixed(2)} ${currency}</td></tr>` : ''}
          <tr>
            <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;color:#555;">Celkový počet účastníkov</td>
            <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;">${totalParticipants}</td>
          </tr>
          ${totalRevenue !== undefined ? `<tr><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;color:#555;">Celková suma
</td><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;">${totalRevenue.toFixed(2)} ${currency}</td></tr>` : ''}
          <tr>
            <td style="padding:10px 0;font-weight:bold;font-size:16px;color:${primaryColor};">Celková suma na vyplatenie</td>
            <td style="padding:10px 0;font-weight:bold;font-size:16px;text-align:right;color:${primaryColor};">${totalEarnings.toFixed(2)} ${currency}</td>
          </tr>
        </table>

        <div style="text-align:center;margin:28px 0;">
          <a
            href="${invoiceUrl}"
            target="_blank"
            rel="noopener noreferrer"
            style="
              display:inline-block;
              background-color:${primaryColor};
              color:#ffffff;
              text-decoration:none;
              padding:12px 24px;
              border-radius:6px;
              font-size:14px;
              font-weight:bold;
            "
          >
            Zobraziť kurz
          </a>
        </div>

        ${policiesSection()}

        <p style="margin-top:24px;font-size:14px;">
          Máte otázky? Kontaktujte nás na <a href="mailto:${supportEmail}" style="color:${primaryColor};text-decoration:none;">${supportEmail}</a>.
        </p>

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Kurz ukončený – záverečná faktúra a informácia o platbe: "${workshopTitle}" | Frafol`, emailBody);
};

interface GearInvoiceItem {
  name: string;
  orderId: string;
  basePrice: number;
  vatAmount: number;
  totalPrice: number;
  shippingCost: number;
  condition: string;
}

interface GearOrderInvoiceParams {
  sentTo: string;
  customerName: string;
  items: GearInvoiceItem[];
  subtotal: number;
  totalShipping: number;
  totalAmount: number;
  transactionId: string;
  paymentDate: string;
  shippingAddress?: string;
  postCode?: string;
  town?: string;
  loginAsCompany?: boolean;
  companyName?: string;
  ico?: string;
  dic?: string;
  ic_dph?: string;
  invoiceUrl: string;
}

const sendGearOrderInvoiceEmail = async (params: GearOrderInvoiceParams): Promise<void> => {
  const {
    sentTo, customerName, items, subtotal, totalShipping, totalAmount,
    transactionId, paymentDate, shippingAddress, postCode, town,
    loginAsCompany, companyName, ico, dic, ic_dph,invoiceUrl
  } = params;

  // Mobile-friendly: one stacked block per item (label | value rows) instead of a
  // 5-column table, which overflowed on phones. No media queries needed, so it
  // renders the same in Gmail, Apple Mail and Outlook.
  const priceRow = (label: string, value: string, bold = false) => `
    <tr>
      <td style="padding:4px 0;font-size:13px;color:#777;">${label}</td>
      <td style="padding:4px 0;font-size:13px;text-align:right;white-space:nowrap;${bold ? 'font-weight:bold;color:#333;' : ''}">${value}</td>
    </tr>`;

  const itemRows = items.map((item) => `
    <div style="border:1px solid #e0e0e0;border-radius:6px;padding:12px 14px;margin-bottom:12px;background-color:#fafafa;">
      <div style="font-size:14px;font-weight:bold;color:#333;word-break:break-word;">${item.name}</div>
      <div style="font-size:12px;color:#777;margin:4px 0 8px;word-break:break-word;">
        Objednávka: ${item.orderId} &bull; Stav: ${item.condition === 'new' ? 'Nové' : 'Použité'}
      </div>
      <table style="width:100%;border-collapse:collapse;" role="presentation">
        ${priceRow('Základ', `${item.basePrice.toFixed(2)} EUR`)}
        ${priceRow('DPH', `${item.vatAmount.toFixed(2)} EUR`)}
        ${priceRow('Doprava', `${item.shippingCost.toFixed(2)} EUR`)}
        <tr><td colspan="2" style="border-top:1px solid #e0e0e0;padding:0;height:4px;"></td></tr>
        ${priceRow('Spolu', `${item.totalPrice.toFixed(2)} EUR`, true)}
      </table>
    </div>
  `).join('');

  const billingRows = loginAsCompany ? `
    <tr><td style="padding:4px 8px;color:#777;font-size:13px;">Názov firmy</td><td style="padding:4px 8px;font-size:13px;">${companyName || ''}</td></tr>
    ${ico ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">IČO</td><td style="padding:4px 8px;font-size:13px;">${ico}</td></tr>` : ''}
    ${dic ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">DIČ</td><td style="padding:4px 8px;font-size:13px;">${dic}</td></tr>` : ''}
    ${ic_dph ? `<tr><td style="padding:4px 8px;color:#777;font-size:13px;">IČ DPH</td><td style="padding:4px 8px;font-size:13px;">${ic_dph}</td></tr>` : ''}
  ` : '';

  const emailBody = `
    <div style="font-family:Arial,sans-serif;max-width:650px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;background-color:#ffffff;">

      <div style="background-color:${primaryColor};text-align:center;padding:24px;">
        <img src="${logoUrl}" alt="Frafol Logo" style="max-width:150px;display:block;margin:0 auto 12px;" />
        <h1 style="color:#ffffff;margin:0;font-size:22px;">Faktúra za objednávku z bazáru</h1>
      </div>

      <div style="padding:28px;color:#333;">
        <p>Dobrý deň,  <strong>${customerName}</strong>,</p>
        <p>Vaša platba bola úspešne spracovaná. Faktúru si môžete stiahnuť po otvorení objednávky kliknutím na tlačidlo nižšie.</p>

        <table style="width:100%;border-collapse:collapse;margin:20px 0;font-size:13px;">
          <tr>
            <td style="padding:4px 8px 4px 0;color:#777;white-space:nowrap;vertical-align:top;">ID transakcie</td>
            <td style="padding:4px 0;text-align:right;font-weight:bold;word-break:break-all;">${transactionId}</td>
          </tr>
          <tr>
            <td style="padding:4px 0;color:#777;">Dátum platby</td>
            <td style="padding:4px 0;text-align:right;">${paymentDate}</td>
          </tr>
          <tr>
            <td style="padding:4px 0;color:#777;">Zakúpené položky</td>
            <td style="padding:4px 0;text-align:right;">${items.length}</td>
          </tr>
        </table>

        <hr style="border:none;border-top:1px solid #e0e0e0;margin:20px 0;" />

        <p style="font-weight:bold;font-size:14px;margin-bottom:8px;">Doručovacia adresa</p>
        <table style="width:100%;border-collapse:collapse;">
          <tr>
           <td style="padding:4px 8px;color:#777;font-size:13px;">Meno</td>
           <td style="padding:4px 8px;font-size:13px;">${customerName}</td>
          </tr>
          ${shippingAddress ? `
            <tr>
              <td style="padding:4px 8px;color:#777;font-size:13px;">Adresa</td>
              <td style="padding:4px 8px;font-size:13px;">${shippingAddress}${postCode ? ', ' + postCode : ''}${town ? ', ' + town : ''}</td>
            </tr>` : ''}
          ${billingRows}
        </table>

        <hr style="border:none;border-top:1px solid #e0e0e0;margin:20px 0;" />

        <p style="font-weight:bold;font-size:14px;margin-bottom:8px;">Objednané položky</p>
        ${itemRows}

        <table style="width:100%;border-collapse:collapse;font-size:14px;margin-top:16px;">
          <tr>
            <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;color:#555;">Medzisúčet položiek</td>
            <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;">${subtotal.toFixed(2)} EUR</td>
          </tr>
          ${totalShipping > 0 ? `<tr><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;color:#555;">Doprava spolu</td><td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;">${totalShipping.toFixed(2)} EUR</td></tr>` : ''}
          <tr>
            <td style="padding:10px 0;font-weight:bold;font-size:16px;color:${primaryColor};">Celková cena vrátane servisného poplatku</td>
            <td style="padding:10px 0;font-weight:bold;font-size:16px;text-align:right;color:${primaryColor};">${totalAmount.toFixed(2)} EUR</td>
          </tr>
        </table>


        <div style="text-align:center;margin:28px 0;">
          <a
            href="${invoiceUrl}"
            target="_blank"
            rel="noopener noreferrer"
            style="
              display:inline-block;
              background-color:${primaryColor};
              color:#ffffff;
              text-decoration:none;
              padding:12px 24px;
              border-radius:6px;
              font-size:14px;
              font-weight:bold;
            "
          >
            Zobraziť faktúru
          </a>
        </div>

        ${policiesSection()}

        ${regardsSection()}
      </div>

      ${emailFooter()}
    </div>
  `;

  await sendEmail(sentTo, `Faktúra za nákup v bazári – ${items.length} ${items.length === 1 ? 'položka' : 'položky'} | FRAFOL`, emailBody);
};

export {
  getServiceTypeLabel,
  otpSendEmail,
  sendBookingNotificationEmail, 
  profileVerifiedEmail, 
  profileDeclinedEmail, 
  passwordChangedEmail, 
  forgotPasswordEmail, 
  bankDetailsChangedEmail, 
  accountBlockedEmail,
  accountDeleteRequestAdminEmail,
  accountDeleteRejectedEmail,
  sendEmailAndNotification, 
  sendFrafolEmail, 
  frafolChoiceRenewalSuccessEmail, 
  frafolChoiceRenewalFailedEmail, 
  frafolChoiceExpiringSoonEmail, 
  frafolChoiceExpiredEmail,
  frafolChoiceCancelledByAdminEmail,
  sendRefundRequiredEmail, 
  sendCancelRequestEmail, 
  sendCancelRequestDeclinedEmail, 
  sendDeliveryAcceptedEmail,
  sendReviewRequestEmail,
  sendReviewSubmittedEmail,
  sendNewMessageEmail,
  sendPaymentSuccessEmail, 
  sendOrderAcceptedEmail, 
  sendBookingRequestEmail,
  sendBookingDeclineEmail, 
  sendCommentOrReplyEmail, 
  sendDeliveryRequestEmail,
  sendExtensionRequestEmail,
  sendExtensionAcceptedEmail,
  sendExtensionRejectedEmail,
  sendOrderDeclinedEmail,
  sendOrderCancelledEmail,
  sendGearMarketplaceApprovedEmail,
  sendGearMarketplaceDeclinedEmail,
  sendGearOrderPayoutCompletedEmail,
  sendWorkshopPayoutCompletedEmail,
  sendEventOrderPayoutCompletedEmail,
  sendGearDeliveryRequestEmail,
  sendGearDeliveryAcceptedEmail,
  sendGearDeliveryDeclinedEmail,
  sendGearOrderCancelledEmail,
  sendGearOrderSoldEmail,
  sendWorkshopDeclinedEmail,
  sendWorkshopApprovedEmail,
  sendWorkshopNewParticipantEmail,
  sendPackageApprovedEmail, 
  sendPackageDeclinedEmail, 
  sendEventOrderRefundCompletedEmail,
  sendOrderAutoCancelledEmail,
  sendOrderAutoDeliveredEmail,
  sendAutoDeliveryReminderEmail,
  sendEventOrderInvoiceEmail, 
  sendWorkshopInvoiceEmail, 
  sendWorkshopProfessionalFinalInvoiceEmail,
  sendGearOrderInvoiceEmail 
};
