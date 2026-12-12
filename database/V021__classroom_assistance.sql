ALTER TABLE tutor_request_runtime ADD COLUMN classroom_context JSON NULL COMMENT '本次选定章节、意图及经学习者确认的局部代码';
ALTER TABLE tutor_message ADD COLUMN classroom_proposal JSON NULL COMMENT '经边界校验的单次课堂建议，需本人确认后才可应用';
