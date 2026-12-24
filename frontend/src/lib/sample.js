// Sample data so the app can be demoed before any Sarvam key or real call.
// Everyone here is fictional. Do not use real patient documents in a demo.

export const SAMPLE_PRESCRIPTION_TEXT = `SAMPLE PRESCRIPTION (fictional patient)
City Heart Clinic, Lucknow
Patient: Kamala Verma, 68 F    Date: 18 Dec 2026
Dx: Hypertension, Type 2 diabetes, post-PCI (Dec 2026)

1. Tab. Aspirin 75 mg        1-0-0   after breakfast
2. Tab. Clopidogrel 75 mg    1-0-0   after breakfast
3. Tab. Atorvastatin 40 mg   0-0-1   after dinner
4. Tab. Metoprolol 25 mg     1-0-1   after food
5. Tab. Metformin 500 mg     1-0-1   with meals

Check BP and sugar daily. Review after 2 weeks.
Dr. A. Mehra, MD DM (Cardiology)`;

export const SAMPLE_DISCHARGE_TEXT = `SAMPLE DISCHARGE SUMMARY (fictional patient)
Kamala Verma, 68 F. Admitted 12 Dec 2026, discharged 16 Dec 2026.
Diagnosis: Unstable angina, angioplasty with one stent (PCI) to LAD.
Advice: walk 10 minutes twice a day, low salt diet, no heavy lifting for 4 weeks.
Return to hospital or call 112 at once for: chest pain or heaviness, breathlessness,
fainting, bleeding from the wrist puncture site, black stools.
Follow-up: Cardiology OPD, 30 Dec 2026, 11:00 AM.`;

export const SAMPLE_MEDICINES = [
  { name: 'Aspirin', dose: '75 mg', timing: ['morning'], withFood: 'after breakfast', purpose: 'heart, blood thinner' },
  { name: 'Clopidogrel', dose: '75 mg', timing: ['morning'], withFood: 'after breakfast', purpose: 'heart stent' },
  { name: 'Atorvastatin', dose: '40 mg', timing: ['night'], withFood: 'after dinner', purpose: 'cholesterol' },
  { name: 'Metoprolol', dose: '25 mg', timing: ['morning', 'night'], withFood: 'after food', purpose: 'blood pressure' },
  { name: 'Metformin', dose: '500 mg', timing: ['morning', 'night'], withFood: 'with meals', purpose: 'sugar' },
];

export const SAMPLE_DISCHARGE = {
  diagnosis: 'unstable angina, treated with one stent (angioplasty) on 14 Dec',
  warningSigns: ['chest pain or heaviness', 'breathlessness', 'fainting', 'bleeding from the wrist', 'black stools'],
  followUp: 'Cardiology OPD on 30 Dec at 11 AM',
};

const ago = (days, h, m) => { const d = new Date(); d.setDate(d.getDate() - days); d.setHours(h, m, 0, 0); return d.toISOString(); };

// Sample on-end payloads, oldest first. They run through the same code as real calls.
export const SAMPLE_CALL_PAYLOADS = [
  {
    call_id: 'sample_1', ended_at: ago(3, 9, 34), duration: 212, call_slot: 'morning', simulated: true,
    output_variables: {
      meds_taken: 'all', missed_meds: '', mood: 'good', sleep_appetite: 'Slept well, ate poha', pain: '', bp_reading: '128/82', sugar_reading: '134 fasting',
      red_flag: 'no', purchase_request: '', message_for_family: 'Tell Puneet the neighbours came to visit.', wants_callback: 'no',
      summary: 'Ma took all her morning tablets and slept well. BP 128/82 and fasting sugar 134, as she read them out. She was cheerful and said the neighbours came to visit.',
    },
    transcript: [
      { role: 'agent', text: 'Hi Ma, namaste! Main Saathi hoon, ek AI assistant jo Puneet ne aapke liye set kiya hai.' },
      { role: 'parent', text: 'Haan beta, bolo.' },
      { role: 'agent', text: 'Aaj subah Aspirin li aapne?' },
      { role: 'parent', text: 'Haan, nashte ke baad le li.' },
    ],
  },
  {
    call_id: 'sample_2', ended_at: ago(2, 20, 41), duration: 188, call_slot: 'night', simulated: true,
    output_variables: {
      meds_taken: 'some', missed_meds: 'Metformin', mood: 'okay', sleep_appetite: 'Skipped dinner, not hungry', pain: 'Mild knee pain',
      bp_reading: '', sugar_reading: '', red_flag: 'no', purchase_request: 'Metformin strip is almost finished; Isabgol', message_for_family: '', wants_callback: 'no',
      summary: 'Ma took Atorvastatin and Metoprolol but missed Metformin because she skipped dinner. She mentioned mild knee pain. She asked for a new Metformin strip and Isabgol.',
    },
  },
  {
    call_id: 'sample_3', ended_at: ago(1, 9, 38), duration: 245, call_slot: 'morning', simulated: true,
    output_variables: {
      meds_taken: 'all', missed_meds: '', mood: 'low', sleep_appetite: 'Woke up twice at night', pain: '', bp_reading: '136/88', sugar_reading: '',
      red_flag: 'no', purchase_request: 'Reading glasses, the old ones broke', message_for_family: 'Asked when Puneet is visiting.', wants_callback: 'yes',
      summary: 'Ma took all her morning tablets. She sounded quiet and said she misses everyone, and asked when you are visiting. Her reading glasses broke and she would like new ones.',
    },
  },
];

// The stage-demo call: a red flag.
export const SAMPLE_RED_FLAG_PAYLOAD = {
  call_id: 'sample_live', duration: 156, call_slot: 'morning', simulated: true,
  output_variables: {
    meds_taken: 'some', missed_meds: 'Metoprolol', mood: 'low', sleep_appetite: 'Did not sleep well', pain: 'Heaviness in the chest since morning',
    bp_reading: '', sugar_reading: '', red_flag: 'yes', red_flag_detail: 'Seene mein bhaari lag raha hai subah se (my chest feels heavy since morning)',
    purchase_request: '', message_for_family: '', wants_callback: 'yes',
    summary: 'Ma said her chest has felt heavy since this morning and she skipped her BP tablet. The agent told her to call 112 right away and transferred the call to you.',
  },
  transcript: [
    { role: 'agent', text: 'Ma, aaj subah Metoprolol li?' },
    { role: 'parent', text: 'Nahi beta, bhool gayi. Aur seene mein bhaari lag raha hai subah se.' },
    { role: 'agent', text: 'Ma, yeh zaroori hai. Abhi 112 par call kijiye. Main Puneet ko abhi line par jod raha hoon.' },
  ],
};

export function sampleSetup() {
  return {
    purpose: { presets: ['meds', 'recovery', 'chronic', 'wellbeing', 'errands'], goal: 'Help Ma stay on track with her heart medicines after the stent, and let me know early if anything worries her.', botName: 'Saathi' },
    parent: { name: 'Kamala Verma', callName: 'Ma', age: '68', phone: '+91 90000 00000', city: 'Lucknow', conditions: 'high BP, type 2 diabetes, stent in Dec 2026', doctorName: 'Dr. A. Mehra (cardiologist)', emergencyName: 'Sunita (neighbour)', emergencyPhone: '+91 90000 00001', notes: 'Hard of hearing in the left ear. Prefers calls after breakfast.' },
    me: { name: 'Puneet', relationship: 'Son', phone: '+91 90000 00002', summaryLanguage: 'en-IN' },
    style: { greeting: 'Hi Ma, namaste!', addressAs: 'aap', tone: 'warm', phrases: ['kaisi ho Ma?', 'apna dhyan rakhna'], signoff: 'Apna dhyan rakhna Ma, phir baat karte hain.', avoid: 'rushing her, English medical terms', openingQuestion: 'Abhi do minute baat kar sakte hain?', notes: 'Puneet jokes a little and calls her Ma, never Mummy.' },
  };
}
