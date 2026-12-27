import 'openai/shims/node';

import { answerVoiceText } from '@clients/voiceText.server';

/** POST /api/thoughts/transcribe — the words of a recording for a field that is already open. */
export async function POST(request: Request) {
  return answerVoiceText(request, {
    route: '/api/thoughts/transcribe',
    operation: 'thought_audio_transcribe_polish',
    name: 'Thoughts transcribe route',
  });
}
