-- V4.7: structured conversation memory on the chat session (see
-- docs/AI-SOP.md §5 and src/app/modules/Chat/session.memory.ts).
-- Nullable JSON: pre-V4.7 sessions simply have no memory yet; the
-- service treats NULL as an empty memory and fills it as the chat goes.
ALTER TABLE "chat_sessions" ADD COLUMN "memory" JSONB;
