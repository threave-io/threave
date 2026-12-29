-- NULL denotes a typed prompt. Very short voice notes can be zero seconds.
ALTER TABLE queued_messages ADD COLUMN voice_duration_seconds INTEGER CHECK (voice_duration_seconds >= 0);
