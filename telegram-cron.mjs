// telegram-cron.mjs — بوت تليجرام مستقل يقرأ من Firebase ويرسل تلقائياً بدون فتح الموقع
const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || "https://zaki-3e902-default-rtdb.europe-west1.firebasedatabase.app";
const TIME_ZONE = "Africa/Cairo";

function getCairoParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map(p => [p.type, p.value]));
  const dayStr = `${parts.year}-${parts.month}-${parts.day}`;
  const hhmm = `${parts.hour}:${parts.minute}`;
  const isThuFriSat = ["Thu", "Fri", "Sat"].includes(parts.weekday);
  return { dayStr, hhmm, isThuFriSat };
}

async function sendTelegram(botToken, chatId, text) {
  const url = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.description || `Telegram HTTP ${res.status}`);
  }
}

async function main() {
  const res = await fetch(`${FIREBASE_DB_URL}/atomers_data.json`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Firebase read failed: ${res.status}`);
  const data = await res.json();
  if (!data) return;

  const tg = data.telegram || {};
  const botToken = String(tg.botToken || "").trim();
  const chatId = String(tg.chatId || "").trim();
  const autoSend = tg.autoSendOnEnd !== false;

  if (!autoSend || !botToken || !chatId) {
    console.log("Telegram auto-send disabled or missing token/chatId.");
    return;
  }

  const { dayStr, hhmm, isThuFriSat } = getCairoParts();
  const dinnerEnd = data.times?.dinner?.end || "21:00";

  // الإرسال التلقائي بعد انتهاء وقت العشاء فقط (تماماً مثل منطق النظام)
  if (hhmm <= dinnerEnd) {
    console.log(`Waiting until after dinner end (${dinnerEnd}). Current Cairo time: ${hhmm}`);
    return;
  }

  const sentKey = `${dayStr}_after_dinner`;
  const alreadySent = Boolean(data.telegramSentLog?.[sentKey]);
  if (alreadySent) {
    console.log(`Already sent for ${sentKey}`);
    return;
  }

  const students = Object.values(data.students || {}).filter(Boolean);
  const totalStudents = students.length;
  const dayRows = Object.values(data.attendance || {}).filter(x => x && x.day === dayStr);

  const mealLabels = {
    breakfast: data.times?.breakfast?.name || "الفطار",
    lunch: data.times?.lunch?.name || "الغداء",
    dinner: data.times?.dinner?.name || "العشاء"
  };

  let msg = "";
  if (isThuFriSat) {
    let totalPresent = 0;
    const lines = ["breakfast", "lunch", "dinner"].map(k => {
      const cnt = new Set(dayRows.filter(r => r.meal === k).map(r => String(r.studentId))).size;
      totalPresent += cnt;
      return `• ${mealLabels[k]}: ${cnt}`;
    }).join("\n");

    msg = `⚛️ ATOMERS — El Dabaa Nuclear School
📊 إجمالي عدد الحضور في كل الوجبات
📅 التاريخ: ${dayStr}
✅ إجمالي الحضور: ${totalPresent}

${lines}`;
  } else {
    let totalAbsent = 0;
    const lines = ["breakfast", "lunch", "dinner"].map(k => {
      const presentCnt = new Set(dayRows.filter(r => r.meal === k).map(r => String(r.studentId))).size;
      const absentCnt = Math.max(0, totalStudents - presentCnt);
      totalAbsent += absentCnt;
      return `• ${mealLabels[k]}: ${absentCnt}`;
    }).join("\n");

    msg = `⚛️ ATOMERS — El Dabaa Nuclear School
📊 إجمالي عدد الغياب في كل الوجبات
📅 التاريخ: ${dayStr}
❌ إجمالي الغياب: ${totalAbsent}

${lines}`;
  }

  await sendTelegram(botToken, chatId, msg.trim());

  // تسجيل الإرسال في Firebase حتى لا يتكرر من أي جهاز أو تشغيل آخر
  await fetch(`${FIREBASE_DB_URL}/atomers_data/telegramSentLog/${encodeURIComponent(sentKey)}.json`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sentAt: new Date().toISOString() })
  });

  console.log(`Telegram report sent for ${sentKey}`);
}

main().catch(err => {
  console.error("Error:", err.message);
  process.exit(1);
});
