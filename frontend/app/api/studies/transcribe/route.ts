import 'openai/shims/node';

import { answerVoiceText } from '@clients/voiceText.server';

/** POST /api/studies/transcribe — the words of a recording for a study note. */
export async function POST(request: Request) {
  return answerVoiceText(request, {
    route: '/api/studies/transcribe',
    operation: 'study_audio_transcribe_polish',
    name: 'Studies transcribe route',
  });
}
