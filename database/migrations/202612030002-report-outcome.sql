-- People who report something are told what was decided.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('recommendation', 'reply', 'message', 'reminder', 'follow', 'like', 'comment',
    'circle_response', 'question_answers', 'path', 'memory', 'waiting', 'start', 'report_outcome'));
