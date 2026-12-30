export interface MotivationalCategory {
  id: string;
  label: string;
  topics: string[];
}

/**
 * Comprehensive, 100% original, Facebook-safe motivational topic library
 * spanning every major high-retention creator category.
 */
export const MOTIVATIONAL_CATEGORIES: MotivationalCategory[] = [
  {
    id: 'discipline-habits',
    label: 'Self-Discipline & Habits',
    topics: [
      'Discipline motivation se sau guna zyada powerful hota hai',
      'Roz sirf 1% behtar bano, saal bhar mein zindagi badal jayegi',
      'Chhoti aadat roz nibhana hi badi kamyabi ka asli raaz hai',
      'Mood ka intezar mat karo, zimmedari se kaam poora karo',
    ],
  },
  {
    id: 'silent-hustle',
    label: 'Silent Hard Work & Success',
    topics: [
      'Khamoshi se mehnat karo aur result se shor machao',
      'Apne sapne sabko mat batao, unhe poora karke dikhao',
      'Jab duniya so rahi ho tab tum apna kal bana rahe ho',
      'Mehnat aisi karo ki tumhari kamyabi khud baat kare',
    ],
  },
  {
    id: 'mindset-belief',
    label: 'Mindset & Self-Belief',
    topics: [
      'Khud par bharosa rakhna hi jeet ki pehli shart hai',
      'Soch badlo to nazar aur naseeb dono badal jaate hain',
      'Jo tum soch sakte ho wo tum mehnat se pa bhi sakte ho',
      'Apni keemat samjho, kam mein samjhauta mat karo',
    ],
  },
  {
    id: 'failure-comeback',
    label: 'Failure to Comeback',
    topics: [
      'Girna haar nahi hai, girkar na uthna asli haar hai',
      'Bure waqt mein jo tika rahe wahi asli champion banta hai',
      'Har nakami tumhe ek naya sabak dekar mazboot banati hai',
      'Aaj ka sangharsh kal ki sabse badi taqat banega',
    ],
  },
  {
    id: 'respect-boundaries',
    label: 'Self-Respect & Boundaries',
    topics: [
      'Sabko khush karne ke chakkar mein khud ko mat kho dena',
      'Jahan tumhari kadar na ho wahan khamoshi se door ho jao',
      'Apna waqt aur izzat sirf unhe do jo ise samajhte hain',
      'Shant rehna kamzori nahi, sabse badi samajhdari hai',
    ],
  },
  {
    id: 'time-focus',
    label: 'Time Value & Focus',
    topics: [
      'Waqt ki kadar karo warna waqt kisi ka intezar nahi karta',
      'Kal par talne ki aadat tumhare sapno ki sabse badi dushman hai',
      'Mobile scroll karne se zindagi nahi, focus lagane se badalti hai',
      'Agle 90 din khud ko de do, result dekhkar khud hairan hoge',
    ],
  },
  {
    id: 'money-growth',
    label: 'Money & Career Growth',
    topics: [
      'Paisa sirf kamane ka nahi, sahi jagah seekhne aur lagane ka khel hai',
      'Skills par kaam karo, kamai khud tumhare peeche aayegi',
      'Gareeb hokar paida hona galti nahi, bina koshish ruke rehna galti hai',
      'Ameer soch roz naye raste dhoondhti hai, bahane nahi',
    ],
  },
  {
    id: 'peace-overthinking',
    label: 'Mental Peace & Letting Go',
    topics: [
      'Har baat ka jawab dena zaroori nahi, sukoon zyada keemti hai',
      'Beete kal ki chinta chhodo, aaj ka din tumhare haath mein hai',
      'Overthinking sirf waqt kharab karti hai, kadam uthane se dar khatam hota hai',
      'Jo cheez tumhare control mein nahi use jaane dena seekho',
    ],
  },
  {
    id: 'loneliness-strength',
    label: 'Inner Strength & Solitude',
    topics: [
      'Akele chalna seekho kyunki mushkil raaste aksar khali hote hain',
      'Khud ka sahara banna hi zindagi ki sabse badi azaadi hai',
      'Andhere mein hi pata chalta hai ki tumhare andar kitni roshni hai',
      'Log aate jaate rahenge, tum apne lakshya par date raho',
    ],
  },
  {
    id: 'study-career',
    label: 'Students & Goal Focus',
    topics: [
      'Aaj ki kitaabon ki mehnat kal ki azaad zindagi likhti hai',
      'Exam ya interview se bada tumhara vishwas aur practice hai',
      'Ek ghanta extra padhna tumhe laakhon logon se aage le jaata hai',
      'Sapna chhota mat dekho, bas roz ek kadam uski taraf badhao',
    ],
  },
  {
    id: 'family-pride',
    label: 'Parents & Responsibility',
    topics: [
      'Maa baap ki mehnat ka karz apni kamyabi aur izzat se chukao',
      'Jab himmat toote to ghar walon ke sapne yaad kar lena',
      'Zimmedari tumhe waqt se pehle mazboot aur samajhdar bana deti hai',
      'Apne parivaar ko garv mehsoos karane se badi koi jeet nahi',
    ],
  },
  {
    id: 'morning-restart',
    label: 'Morning Energy & Restart',
    topics: [
      'Har nayi subah ek naya mauka hai khud ko dubara banane ka',
      'Pehle ek ghante ki aadat tumhara poora din tay karti hai',
      'Kal jaisa bhi tha, aaj se ek behtar shuruaat ho sakti hai',
      'Apni zindagi ki kahani khud likho, kismat ke bharose mat baitho',
    ],
  },
];

export const ALL_MOTIVATIONAL_TOPICS: string[] = MOTIVATIONAL_CATEGORIES.flatMap(
  (c) => c.topics,
);

export const FACEBOOK_SAFE_CONTENT_RULES = `Facebook Safety & Originality Rules (STRICT):
- 100% original empowering motivational content only. Never copy copyrighted movie dialogues, song lyrics, or famous branded quotes verbatim.
- Zero hate speech, zero violence, zero self-harm references, zero abuse/profanity, zero harassment, zero political or religious attacks.
- Zero spam or engagement-bait claims (never say "comment YES or bad luck" or "share to 10 people").
- Zero misleading financial, medical, or guaranteed-results promises.
- Keep tone uplifting, honest, respectful, grounded, and safe for Facebook Reels reach and monetization.
- Never mention Instagram, TikTok, YouTube, or other platforms.`;
