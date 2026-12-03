import hmac
import io
import os
import wave
from contextlib import asynccontextmanager
from threading import BoundedSemaphore

from fastapi import FastAPI, Header, HTTPException, Response
from piper import PiperVoice
from pydantic import BaseModel, Field

slots = BoundedSemaphore(2)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.secret = os.environ["TEACHER_TTS_SECRET"]
    if len(app.state.secret) < 32:
        raise RuntimeError("TEACHER_TTS_SECRET must be at least 32 characters.")
    app.state.voice = PiperVoice.load(os.environ["TEACHER_TTS_MODEL"])
    # Load and warm the ONNX graph before accepting requests.
    next(iter(app.state.voice.synthesize("Ready.")))
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


class Sentence(BaseModel):
    text: str = Field(min_length=1, max_length=800)


@app.get("/health")
def health():
    return {"ready": True}


@app.post("/synthesize")
def synthesize(sentence: Sentence, authorization: str = Header(default="")):
    if not hmac.compare_digest(authorization.encode(), ("Bearer " + app.state.secret).encode()):
        raise HTTPException(401, "Unauthorized")
    if not sentence.text.strip():
        raise HTTPException(422, "Sentence is empty")
    if not slots.acquire(blocking=False):
        raise HTTPException(429, "Synthesizer is busy")
    try:
        output = io.BytesIO()
        with wave.open(output, "wb") as wav_file:
            app.state.voice.synthesize_wav(sentence.text, wav_file)
        output.seek(0)
        with wave.open(output, "rb") as wav_file:
            duration = wav_file.getnframes() / wav_file.getframerate()
        return Response(output.getvalue(), media_type="audio/wav", headers={
            "X-Duration-Seconds": str(duration), "Cache-Control": "no-store",
        })
    finally:
        slots.release()
