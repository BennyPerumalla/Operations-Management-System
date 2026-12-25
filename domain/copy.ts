import { languages, type Language, type Shipment, type Choice, type Policy } from './model.ts';

// Customer-facing text is controlled by the policy layer. No free-form model output.
export function pick(lang: Language, en: string, hinglish: string, hi: string, ta: string) {
  return [en, hinglish, hi, ta][languages.indexOf(lang)] || en;
}
export function response(s: Shipment, key: keyof typeof lines) {
  return lines[key][languages.indexOf(s.lang)];
}
export const lines = {
  Unreachable: [
    'We missed you on our delivery attempt. What day and time would work for another try?',
    'Delivery ke waqt aapse contact nahi hua. Dobara delivery kis din aur kis time karein?',
    'डिलीवरी के समय आपसे संपर्क नहीं हुआ। दोबारा किस दिन और किस समय आएँ?',
    'டெலிவரியின்போது உங்களைத் தொடர்புகொள்ள முடியவில்லை. மீண்டும் எந்த நாள், எந்த நேரத்தில் வரலாம்?',
  ],
  'Future delivery': [
    'We noted you asked to deliver later. Which day (today to 3 days ahead, excluding Sundays) and slot works for you?',
    'Aapne baad mein delivery maangi thi. Aaj se agle 3 din (Sunday chhodkar) mein kaunsa din aur slot theek rahega?',
    'आपने बाद में डिलीवरी का अनुरोध किया था। आज से अगले 3 दिनों में (रविवार छोड़कर) कौन सा दिन और समय ठीक रहेगा?',
    'பின்னர் டெலிவரி செய்யுமாறு கேட்டிருந்தீர்கள். இன்று முதல் அடுத்த 3 நாட்களில் (ஞாயிறு தவிர) எந்த நாள், நேரம் வசதியாக இருக்கும்?',
  ],
  'Wrong address': [
    'We couldn’t find your address. Please share the house number, street, nearby landmark and six-digit PIN.',
    'Address nahi mila. House number, street, landmark aur 6 digit PIN bhej dijiye.',
    'आपका पता नहीं मिला। मकान नंबर, गली, पास की पहचान और छह अंकों का पिन कोड भेजें।',
    'உங்கள் முகவரி கிடைக்கவில்லை. வீட்டு எண், தெரு, அருகிலுள்ள அடையாளம் மற்றும் ஆறு இலக்க அஞ்சல் குறியீட்டைச் சொல்லுங்கள்.',
  ],
  'Missing landmark': [
    'Our rider could use a landmark. What should they look for nearby?',
    'Rider ke liye paas ka landmark bata sakte hain?',
    'कृपया पास की कोई पहचान बताइए।',
    'அருகில் உள்ள ஓர் அடையாளத்தைச் சொல்ல முடியுமா?',
  ],
  'Not ordered': [
    'Our rider heard that you didn’t order this parcel. Do you recognise the order, or should we return it?',
    'Rider ko bataya gaya ki aapne order nahi kiya. Aap parcel lenge ya wapas bhejein?',
    'हमें बताया गया कि आपने ऑर्डर नहीं किया। क्या आप पार्सल लेंगे या इसे वापस भेजें?',
    'நீங்கள் ஆர்டர் செய்யவில்லை என்று தகவல் வந்தது. பார்சல் வேண்டுமா அல்லது திருப்பி அனுப்பலாமா?',
  ],
  Refused: [
    'This parcel was declined. Would you like another attempt or should we return it?',
    'Parcel refuse hua tha. Dobara delivery karein ya wapas bhejein?',
    'पार्सल लेने से मना किया गया था। दोबारा भेजें या वापस करें?',
    'பார்சல் மறுக்கப்பட்டது. மீண்டும் அனுப்பவா அல்லது திருப்பி அனுப்பவா?',
  ],
  'COD issue': [
    'Cash payment didn’t work out. Would you like to switch to prepaid online payment or choose another delivery slot?',
    'Cash payment nahi ho payi. Prepaid online payment karna chahenge ya naya delivery slot?',
    'नकद भुगतान नहीं हो पाया। क्या आप ऑनलाइन प्रीपेड भुगतान करना चाहेंगे या नया समय चुनेंगे?',
    'பணமாகச் செலுத்த முடியவில்லை. ஆன்லைனில் முன்பணம் செலுத்த விரும்புகிறீர்களா அல்லது வேறு நேரம் வேண்டுமா?',
  ],
  slot: [
    'Choose morning (9–12), afternoon (12–5), or evening (5–8), IST.',
    'Subah (9–12), dopahar (12–5) ya shaam (5–8) IST?',
    'सुबह (9–12), दोपहर (12–5) या शाम (5–8) IST?',
    'காலை (9–12), மதியம் (12–5) அல்லது மாலை (5–8) IST?',
  ],
  day: [
    'Please choose a day from today to 3 days ahead (excluding Sunday).',
    'Kripya aaj se agle 3 din mein koi din chunein (Sunday ko delivery nahi hoti).',
    'कृपया आज से अगले 3 दिनों में कोई दिन चुनें (रविवार को डिलीवरी नहीं होती)।',
    'இன்று முதல் அடுத்த 3 நாட்களில் ஒரு நாளைத் தேர்ந்தெடுக்கவும் (ஞாயிற்றுக்கிழமை டெலிவரி இல்லை).',
  ],
  sunday: [
    'We do not deliver on Sundays. Please pick another day from today to 3 days ahead.',
    'Sunday ko delivery nahi hoti. Kripya aaj se agle 3 din mein koi aur din chunein.',
    'रविवार को डिलीवरी नहीं होती। कृपया आज से अगले 3 दिनों में कोई दूसरा दिन चुनें।',
    'ஞாயிற்றுக்கிழமை டெலிவரி இல்லை. இன்று முதல் அடுத்த 3 நாட்களில் வேறு ஒரு நாளைத் தேர்ந்தெடுக்கவும்.',
  ],
  pin: [
    'That PIN code looks incomplete or invalid. Please send a valid six-digit PIN for this address.',
    'Yeh PIN code sahi nahi lag raha. Kripya is address ka valid 6 digit PIN bhej dijiye.',
    'यह पिन कोड अधूरा या अमान्य लगता है। कृपया इस पते का सही छह अंकों वाला पिन कोड भेजें।',
    'இந்த அஞ்சல் குறியீடு முழுமையாக இல்லை அல்லது தவறானது. இந்த முகவரிக்கான சரியான ஆறு இலக்க அஞ்சல் குறியீட்டை அனுப்புங்கள்.',
  ],
  street: [
    'Please send the house number and street.',
    'House number aur street bhej dijiye.',
    'मकान नंबर और गली भेजें।',
    'வீட்டு எண் மற்றும் தெருவை அனுப்புங்கள்.',
  ],
  unsupported: [
    'I can’t verify serviceability for this PIN code. Please share another serviceable 6-digit PIN or ask for an operator.',
    'Is PIN code par serviceability verify nahi hui. Koi aur serviceable 6 digit PIN bhejein ya operator se baat karein.',
    'इस पिन कोड पर डिलीवरी सेवा उपलब्ध नहीं है या सत्यापित नहीं हो सकी। दूसरा सही छह अंकों का पिन कोड भेजें या ऑपरेटर से बात करें।',
    'இந்த அஞ்சல் குறியீட்டில் டெலிவரி சேவை சரிபார்க்க முடியவில்லை. வேறு சரியான ஆறு இலக்க அஞ்சல் குறியீட்டை அனுப்பவும் அல்லது உதவியாளரைக் கேட்கவும்.',
  ],
  stop: [
    'You’re opted out. No more messages or reminders will be sent.',
    'Aapko opt-out kar diya gaya hai. Ab aapko koi message ya reminder nahi aayega.',
    'आपको ऑप्ट-आउट कर दिया गया है। अब आपको कोई संदेश या रिमाइंडर नहीं भेजा जाएगा।',
    'நீங்கள் நிறுத்தப்பட்டுவிட்டீர்கள். இனி எந்தச் செய்தியும் நினைவூட்டலும் அனுப்பப்படாது.',
  ],
  close: [
    'I understand you’re upset. I’ll close this chat politely with no changes made. If you need help later, please reach our operations desk.',
    'Main aapki narazgi samajhta hoon. Chat yahi band kar raha hoon, delivery mein koi change nahi hua. Zaroorat ho toh operations desk se contact karein.',
    'मैं आपकी परेशानी समझता हूँ। बिना किसी बदलाव के यह बातचीत यहीं समाप्त कर रहा हूँ। सहायता के लिए हमारी ऑपरेशंस टीम से संपर्क करें।',
    'உங்கள் சிரமத்தைப் புரிந்துகொள்கிறேன். எந்த மாற்றமும் செய்யாமல் இந்த உரையாடலை முடிக்கிறேன். உதவிக்கு எங்கள் செயல்பாட்டுக் குழுவைத் தொடர்புகொள்ளலாம்.',
  ],
  handoff: [
    'An operator from our operations desk will check this for you. I’ve paused automatic changes.',
    'Hamari operations team ke operator ise check karenge. Automatic changes rok diye gaye hain.',
    'हमारी ऑपरेशंस टीम के ऑपरेटर इसकी जाँच करेंगे। अपने आप बदलाव नहीं होगा।',
    'எங்கள் செயல்பாட்டுக் குழுவின் உதவியாளர் இதைச் சரிபார்ப்பார். தானியங்கி மாற்றங்கள் நிறுத்தப்பட்டன.',
  ],
  safe: [
    'I can’t offer refunds, discounts, or coupons—I can only help with your delivery. Would you like to schedule a re-attempt or return the parcel?',
    'Main refund, discount ya coupon nahi de sakta—sirf delivery mein madad kar sakta hoon. Kya aap dobara delivery schedule karna chahenge ya parcel wapas bhejein?',
    'मैं रिफ़ंड, छूट या कूपन नहीं दे सकता—मैं केवल डिलीवरी में मदद कर सकता हूँ। क्या आप दोबारा डिलीवरी शेड्यूल करना चाहेंगे या पार्सल वापस भेजें?',
    'என்னால் பணம் திரும்பவோ தள்ளுபடியோ வழங்க முடியாது—டெலிவரிக்கு மட்டுமே உதவ முடியும். மீண்டும் டெலிவரி செய்யலாமா அல்லது பார்சலைத் திருப்பி அனுப்பலாமா?',
  ],
  redirect: [
    'I can only help with your delivery for this order. Would you like to pick a new delivery slot, update the address, pay online, or cancel?',
    'Main sirf is order ki delivery mein madad kar sakta hoon. Kya aap naya delivery slot, address update, prepaid link ya return chahte hain?',
    'मैं केवल इस ऑर्डर की डिलीवरी में मदद कर सकता हूँ। क्या आप नया समय चुनना, पता बदलना, ऑनलाइन भुगतान या ऑर्डर वापस करना चाहते हैं?',
    'இந்த ஆர்டரின் டெலிவரிக்கு மட்டுமே உதவ முடியும். புதிய நேரம், முகவரி மாற்றம், ஆன்லைன் கட்டணம் அல்லது ரத்து செய்ய வேண்டுமா?',
  ],
  no: [
    'I’ve discarded that change. What would you prefer?',
    'Pichla change hata diya. Ab kya karna chahenge?',
    'वह बदलाव हटा दिया है। आप क्या चाहेंगे?',
    'அந்த மாற்றத்தை நீக்கிவிட்டேன். என்ன செய்ய விரும்புகிறீர்கள்?',
  ],
  clarify: [
    'Could you clarify that? I can help with a re-attempt slot, address update, prepaid link, or connecting you to an operator.',
    'Thoda aur batayenge? Main naya slot, address update, prepaid link ya operator se jod sakta hoon.',
    'कृपया थोड़ा और बताइए। मैं दोबारा डिलीवरी, पता बदलने, प्रीपेड लिंक या ऑपरेटर से जोड़ने में मदद कर सकता हूँ।',
    'தயவுசெய்து தெளிவாகச் சொல்ல முடியுமா? புதிய நேரம், முகவரி மாற்றம், முன்பணம் அல்லது உதவியாளருடன் இணைக்க உதவலாம்.',
  ],
  reminder: [
    'One quick reminder. Do you still need help with this delivery? Reply here and we’ll take care of it.',
    'Ek reminder. Kya aapko abhi bhi delivery mein help chahiye? Reply karein, hum madad karenge.',
    'एक बार याद दिला रहे हैं। क्या आपको अभी भी डिलीवरी में मदद चाहिए? उत्तर दें, हम मदद करेंगे।',
    'ஒரு நினைவூட்டல். இந்த டெலிவரிக்கு இன்னும் உதவி வேண்டுமா? பதிலளிக்கவும், நாங்கள் உதவுகிறோம்.',
  ],
  done: [
    'Confirmed. Your delivery request has been saved to the TMS.',
    'Ho gaya. Aapki delivery request TMS mein save ho gayi hai.',
    'पुष्टि हो गई। आपका डिलीवरी अनुरोध TMS में दर्ज हो गया है।',
    'உறுதி செய்யப்பட்டது. உங்கள் டெலிவரி கோரிக்கை TMS-ல் பதிவு செய்யப்பட்டது.',
  ],
  returned: [
    'Understood. The return (RTO) has been confirmed in the TMS. Thank you.',
    'Theek hai, return (RTO) TMS mein confirm ho gaya hai. Shukriya.',
    'ठीक है, वापसी (RTO) की पुष्टि TMS में हो गई है। धन्यवाद।',
    'திருப்பி அனுப்புவது (RTO) TMS-ல் உறுதியானது. நன்றி.',
  ],
  pending: [
    'I’m checking the TMS record. Please don’t submit again.',
    'TMS record check ho raha hai. Dobara mat bhejiye.',
    'TMS रिकॉर्ड की जाँच हो रही है। दोबारा अनुरोध न भेजें।',
    'TMS பதிவைச் சரிபார்க்கிறேன். மீண்டும் அனுப்ப வேண்டாம்.',
  ],
};
export function greeting(s: Shipment, rule: Policy) {
  const hello =
    rule.tone === 'Friendly' ? pick(s.lang, 'Hi!', 'Namaste!', 'नमस्ते!', 'வணக்கம்!') + ' ' : '';
  return hello + s.brand + ' · ' + response(s, s.reason);
}
export function confirmText(s: Shipment, c: Choice) {
  const word = (...args: [string, string, string, string]) => pick(s.lang, ...args);
  let summary = c.detail;
  if (c.kind === 'Reschedule') {
    const period = c.slot!.startsWith('Morning')
      ? word('Morning', 'Subah', 'सुबह', 'காலை')
      : c.slot!.startsWith('Evening')
        ? word('Evening', 'Shaam', 'शाम', 'மாலை')
        : word('Afternoon', 'Dopahar', 'दोपहर', 'மதியம்');
    summary = c.day + ' · ' + period + ' ' + c.slot!.slice(c.slot!.indexOf('(')) + ' IST';
  }
  if (c.kind === 'Return')
    summary = word(
      'Return this parcel to the sender',
      'Parcel wapas bhejna',
      'पार्सल वापस भेजना',
      'பார்சலைத் திருப்பி அனுப்புவது',
    );
  if (c.kind === 'Prepaid')
    summary = word(
      'Switch to prepaid online payment (payment link will be sent by TMS). No payment is taken in this chat',
      'Prepaid online payment par switch karna (payment link TMS bhejega). Yahan payment nahi li jaati',
      'प्रीपेड ऑनलाइन भुगतान पर बदलना (भुगतान लिंक TMS भेजेगा)। इस चैट में भुगतान नहीं लिया जाता',
      'முன்பணம் ஆன்லைன் கட்டணத்திற்கு மாற்றம் (இணைப்பை TMS அனுப்பும்). இங்கே பணம் பெறப்படாது',
    );
  if (c.kind === 'Address') {
    const parts = [c.street, c.landmark ? 'near ' + c.landmark : '', c.pin].filter(Boolean);
    summary = word('New address', 'Naya address', 'नया पता', 'புதிய முகவரி') + ' · ' + parts.join(', ');
  }
  if (c.kind === 'Landmark')
    summary = word('Landmark', 'Landmark', 'पहचान', 'அடையாளம்') + ' · ' + c.detail;

  const riskNote =
    c.kind === 'Reschedule' && s.riskWarning
      ? ' ' +
        word(
          'Tip: Since earlier attempts missed in a similar window, an evening slot may be easier—or confirm this slot to keep it.',
          'Tip: Pehle is time par miss hua tha, shaam ka slot try kar sakte hain—ya yahi confirm karein.',
          'सुझाव: पहले भी संपर्क नहीं हो पाया था, शाम का समय सुविधाजनक हो सकता है—या यही पुष्टि करें।',
          'குறிப்பு: முன்பும் தொடர்புகொள்ள முடியவில்லை; மாலை நேரம் வசதியாக இருக்கலாம்—அல்லது இதையே உறுதிசெய்யவும்.',
        )
      : '';

  return (
    summary +
    '. ' +
    word(
      'Is that correct? Reply Yes or send a correction.',
      'Sahi hai? Haan likhein ya change batayein.',
      'सही है? हाँ लिखें या बदलाव बताएँ।',
      'சரியா? ஆம் என பதிலளிக்கவும் அல்லது மாற்றத்தைச் சொல்லவும்.',
    ) +
    riskNote
  );
}
