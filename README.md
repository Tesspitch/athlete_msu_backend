# Admin จัดการกิจกรรม

เปิด `/admin/` จาก Vite ในโฟลเดอร์ `frontend` ด้วยบัญชีผู้ดูแล `/account/` ใช้ทั้งเข้าสู่ระบบและสร้างบัญชีผู้สมัคร ส่วน `/register/?event=<UUID>` เป็นหน้าเตรียมสมัครที่ต้องเข้าสู่ระบบและอ่านเฉพาะโปรไฟล์ของเจ้าของบัญชี

## เชื่อม TiDB ในเครื่อง

1. ตรวจผู้ใช้และ UUID ซ้ำก่อนใช้ `migrations/003_member_auth.sql` ในฐาน dev เพื่อเตรียมตาราง session, rate limit และ unique keys
2. ใน `backend/.env` ใส่ `DATABASE_URL` แบบ `mysql://` ของ TiDB Cloud Starter หรือ Essential ใช้ `DATABASE_USERNAME` และ `DATABASE_PASSWORD` แยกได้ ค่าที่กรอกแยกมีผลเหนือค่าที่อยู่ใน URL
3. กำหนด `Member.role_id` ของบัญชีผู้ดูแลให้เชื่อมกับแถว `Role.role_name = 'ADMIN'` และใช้ชื่อผู้ใช้ตัวพิมพ์เล็ก รัน `npm run auth:hash` ใน terminal เพื่อสร้างค่า `password_hash` สำหรับบัญชี bootstrap สคริปต์พิมพ์เฉพาะ hash สำหรับนำไปบันทึกในฐาน dev บัญชีที่สมัครผ่านเว็บจะใช้แถว `Role.role_name = 'MEMBER'` ซึ่งต้องมีเพียงหนึ่งแถว
4. รัน `npm ci` และ `npm run admin:dev` ใน `backend` ตั้ง `API_PROXY_TARGET` ใน `frontend/.env` ให้ชี้ไปที่ Backend (ค่าเริ่มต้น `http://127.0.0.1:8791`) แล้วเปิดหรือรีสตาร์ต Vite ด้วย `npm run dev` ใน `frontend` หากยังไม่มีไฟล์ ให้คัดลอกจาก `frontend/.env.example`

ใช้ schema ปัจจุบันใน repo และข้อมูลหลัก `Acc_Type` กับ `Size` ที่มีอยู่แล้ว โหมด TiDB ต้องกรอกสถานที่ วันเริ่มและสิ้นสุดงาน และวันเปิดสมัครแม้บันทึกฉบับร่าง เพราะคอลัมน์ใน `Event_Detail` กำหนด `NOT NULL` การบันทึก `Event`, รายละเอียด, ระยะ, ไซส์และของที่ระลึกใช้ transaction เดียวกัน ส่วนรายชื่อผู้สมัครและสถานะชำระเงินอ่านจากฐานข้อมูลอย่างเดียว

รูปอยู่ใน R2 จำลองที่ `.wrangler/admin-media` และมี metadata กับการอ้างอิงใน `Media` / `Detail_Media` เมื่อบันทึกกิจกรรม Tiptap JSON อยู่ใน `Event_Detail.description` หากทดสอบฐาน dev ให้ใช้พื้นที่ R2 จำลองนี้กับฐานชุดเดียวกันเพื่อรักษาการอ้างอิงรูป

## ตั้งค่าก่อนเปิดใช้งานจริง

- ให้หน้าเว็บและ `/api` อยู่บน HTTPS origin เดียวกัน โดยตั้ง routing ที่โฮสต์จริงสำหรับ `/api/*` ไปยัง Worker ค่า `API_PROXY_TARGET` ใช้กับ `vite dev` และ `vite preview` ตั้ง `APP_ORIGIN` เป็น origin ที่ไม่มี path และกำหนด Turnstile Site Key กับ Secret Key ฝั่ง Worker ระบบตรวจ origin ทุกคำขอที่เขียนข้อมูลและตรวจ Turnstile ตอนเข้าสู่ระบบ/สร้างบัญชีนอกโหมด localhost
- กำหนด R2 binding `EVENT_MEDIA` เป็นพื้นที่รูปที่ Admin เข้าถึงได้ และตั้ง cron ให้ Worker ล้าง session หมดอายุและข้อมูล rate limit เก่า
- ทดสอบการเข้าสู่ระบบบน Worker ที่ deploy จริงและตรวจ CPU budget ของ scrypt ก่อนเปิดใช้งาน แผนฟรีอาจไม่รองรับค่า CPU ที่จำเป็น ระบบใช้ cookie ที่ป้องกัน JavaScript อ่านได้ และตรวจบทบาทจากฐานข้อมูลทุกครั้งที่เรียก API Admin
- ระบบบัญชีเก่าที่สร้าง hash คนละรูปแบบต้องใช้ขั้นตอนตั้งรหัสใหม่ก่อนใช้การเข้าสู่ระบบชุดนี้ หน้าเตรียมสมัครตรวจ session และ ownership แล้ว ส่วนการส่งใบสมัครและชำระเงินจริงยังเป็นงานถัดไป

## ตรวจสลิปด้วยผู้ดูแล

เปิดกิจกรรมในโหมดดูข้อมูล ไปที่ **รายชื่อผู้สมัคร** แล้วกด **ดูสลิป** ระบบใช้ `Slip` ล่าสุดของ `Payment` ล่าสุดและเปิดรูปผ่าน API ที่ตรวจ session และบทบาท Admin

- ผูก R2 bucket แบบ private เข้ากับ Worker ด้วย binding `PAYMENT_SLIPS` โหมด `admin:dev` มี bucket จำลองชื่อ `msu-private-payment-slips-preview` แยกจากรูปกิจกรรม
- `Slip.slip_object_key` ต้องตรงกับ key ของรูป JPG, PNG หรือ WebP ขนาดไม่เกิน 8 MB ใน bucket นั้น ระบบใช้ ID ใบสมัครและสลิปหา key จากฐานข้อมูล
- ส่งรายการเข้าคิวด้วย `Event_Regis.regis_status = PENDING_PAYMENT`, `Payment_Status.status = UNDER_REVIEW` และ `Slip.status = PENDING` ใช้ข้อมูลหลัก `PAID` และ `REJECTED` อย่างละหนึ่งแถวใน `Payment_Status` ระบบบันทึก `Payment.verify_by` และ `verify_at` จากบัญชีผู้ตรวจ
- การอนุมัติยืนยันใบสมัคร การไม่อนุมัติคงใบสมัครไว้ที่รอชำระเงิน หน้า Admin นี้ใช้ตรวจด้วยคน การอัปโหลดจากหน้าผู้สมัครและการตรวจรายการโอนกับผู้ให้บริการภายนอกยังไม่มี
- เมื่อเพิ่มการส่งสลิปใหม่ ให้ transaction ฝั่งอัปโหลดล็อกแถว `Event_Regis` ก่อนเปลี่ยน `Payment` และเพิ่ม `Slip` ตามลำดับเดียวกับการตรวจ เพื่อป้องกันการอนุมัติสลิปฉบับเก่าพร้อมกับการส่งฉบับใหม่

# PromptPay QR

`src/modules/payment/promptpay.js` สร้าง SVG ตาม Thai QR Payment Tag 29 รองรับเบอร์มือถือไทย เลขบัตรประชาชนหรือเลขผู้เสียภาษี 13 หลัก และ e-Wallet ID 15 หลัก ใช้เฉพาะตัวเลขเพื่อรักษาเลขศูนย์นำหน้า

ติดตั้ง dependency ด้วย `npm ci` จากโฟลเดอร์ `backend` สำหรับรัน Worker ในเครื่อง ให้ใส่ `PROMPTPAY_RECIPIENT_ID` ใน `.env` หรือคัดลอก `.env.example` หากยังไม่มีไฟล์ เมื่อ deploy ให้ตั้งค่าผ่าน environment binding ฝั่ง Cloudflare Worker

```js
import { createPromptPayQr } from './src/modules/payment/promptpay.js'

const { svg } = createPromptPayQr(env, 15025) // 150.25 บาท
const response = new Response(svg, {
  headers: {
    'Content-Type': 'image/svg+xml; charset=utf-8',
    'Cache-Control': 'no-store',
  },
})
```

ยอดเงินเป็นจำนวนเต็มหน่วยสตางค์และต้องมากกว่าศูนย์ เมื่อต่อระบบรับสมัคร ให้ backend ตรวจสิทธิ์เข้าถึงรายการชำระเงินและอ่านยอดจาก `Payment.amount` ที่บันทึกไว้ก่อนแปลงเป็นสตางค์ งานฟรีใช้สถานะ `FREE` และข้ามขั้นตอนสร้าง QR

การสร้าง QR ทำในเครื่องหรือใน Worker ได้โดยไม่ต้องใช้ API key โมดูลนี้มีเฉพาะการสร้าง QR ส่วนสถานะชำระเงินให้อัปเดตหลังตรวจสอบรายการชำระเงินจริงตามขั้นตอนของระบบ

## ทดสอบสแกนในเครื่อง

ใส่รหัสผู้รับที่ผูกพร้อมเพย์ใน `PROMPTPAY_RECIPIENT_ID` ใน `.env` จากนั้นรัน `npm run promptpay:scan` จากโฟลเดอร์ `backend` เปิด `http://127.0.0.1:4177/` บนจอคอมพิวเตอร์ แล้วกรอกยอดเป็นบาทและกด **สร้าง QR** ตรวจชื่อผู้รับและยอดเงินในแอปธนาคารก่อนออกจากหน้ารายการ

ตั้ง `PROMPTPAY_RECIPIENT_NAME` ใน `.env` เพื่อแสดงชื่อบนบัตร QR ได้ ชื่อนี้มาจากค่าในระบบและใช้เพื่อแสดงผลเท่านั้น ชื่อบัญชีที่ยืนยันได้มาจากแอปธนาคารหลังสแกน เมื่อเชื่อมฐานข้อมูลแล้วสามารถใช้ `PromptPay_Recipient.display_name` เพื่อแสดงชื่อแทนค่าใน `.env`
