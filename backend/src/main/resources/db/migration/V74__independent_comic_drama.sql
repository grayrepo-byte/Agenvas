-- The unreleased canvas import endpoint has been retired. Do not repurpose a canvas as a series.
DROP TABLE public.comic_drama_storyboard_import;

ALTER TABLE public.project
    DROP CONSTRAINT ck_project_purpose,
    ADD CONSTRAINT ck_project_purpose CHECK (purpose IN ('CANVAS', 'IMAGE_STUDIO', 'VIDEO_STUDIO', 'COMIC_DRAMA'));
COMMENT ON COLUMN public.project.purpose IS '授权与存储用途。每部漫剧有独立的 COMIC_DRAMA 作用域，普通项目使用 CANVAS';
COMMENT ON CONSTRAINT ck_project_purpose ON public.project IS '限定画布、漫剧和独立图片与视频工作台的用途';

CREATE TABLE public.comic_drama_production (
    project_id uuid PRIMARY KEY,
    owner_id uuid NOT NULL,
    purpose varchar(32) NOT NULL DEFAULT 'COMIC_DRAMA',
    creation_key uuid NOT NULL,
    creation_hash varchar(64) NOT NULL,
    version bigint NOT NULL DEFAULT 1,
    status varchar(32) NOT NULL,
    state_json jsonb NOT NULL,
    last_command uuid,
    last_command_hash varchar(64),
    next_action_at timestamptz,
    updated_at timestamptz NOT NULL,
    CONSTRAINT comic_drama_production_scope_fk FOREIGN KEY (owner_id, purpose, project_id)
        REFERENCES public.project(owner_id, purpose, id),
    CONSTRAINT comic_drama_production_scope_check CHECK (purpose = 'COMIC_DRAMA'),
    CONSTRAINT comic_drama_production_creation_key UNIQUE (owner_id, creation_key),
    CONSTRAINT comic_drama_production_version_check CHECK (version > 0),
    CONSTRAINT comic_drama_production_state_check CHECK (jsonb_typeof(state_json) = 'object'
        AND state_json @> '{"schemaVersion":1}'::jsonb),
    CONSTRAINT comic_drama_production_status_check CHECK (status IN
        ('IDLE', 'RUNNING', 'REVIEW', 'AWAITING_APPROVAL', 'PAUSED', 'BLOCKED', 'COMPLETED')),
    CONSTRAINT comic_drama_production_due_check CHECK ((status = 'RUNNING') = (next_action_at IS NOT NULL)),
    CONSTRAINT comic_drama_production_command_check CHECK ((last_command IS NULL) = (last_command_hash IS NULL))
);
CREATE INDEX idx_comic_drama_production_due ON public.comic_drama_production(next_action_at, project_id)
    WHERE status = 'RUNNING';

COMMENT ON TABLE public.comic_drama_production IS '每部独立漫剧的制作设置、当前阶段和可恢复的编排位置，任务状态仍以 Task 为准';
COMMENT ON COLUMN public.comic_drama_production.project_id IS '每部剧独立的素材与任务授权作用域';
COMMENT ON COLUMN public.comic_drama_production.owner_id IS '认证创作者身份';
COMMENT ON COLUMN public.comic_drama_production.purpose IS '复合外键限定在漫剧作用域';
COMMENT ON COLUMN public.comic_drama_production.creation_key IS '客户端创建命令的稳定身份';
COMMENT ON COLUMN public.comic_drama_production.creation_hash IS '创建命令的规范化摘要，防止重用身份创建不同作品';
COMMENT ON COLUMN public.comic_drama_production.version IS '制作进度与人工控制的 CAS 版本，独立于创作正文';
COMMENT ON COLUMN public.comic_drama_production.status IS '当前调度、等待审核、暂停或完成状态';
COMMENT ON COLUMN public.comic_drama_production.state_json IS '阶段、固定输入修订、设置、已授权报价和任务回执指针，无凭据及模型私有推理';
COMMENT ON COLUMN public.comic_drama_production.last_command IS '最近一次成功人工控制命令的幂等身份';
COMMENT ON COLUMN public.comic_drama_production.last_command_hash IS '最近人工控制命令的规范化内容摘要';
COMMENT ON COLUMN public.comic_drama_production.next_action_at IS '下次允许推进或核对原任务的时间，暂停时为空';
COMMENT ON COLUMN public.comic_drama_production.updated_at IS '最近一次制作状态变化时间';
COMMENT ON CONSTRAINT comic_drama_production_pkey ON public.comic_drama_production IS '每部剧只有一条活动制作状态';
COMMENT ON INDEX public.comic_drama_production_pkey IS '按剧读取和串行推进制作进度';
COMMENT ON CONSTRAINT comic_drama_production_scope_fk ON public.comic_drama_production IS '属主与用途必须同时匹配';
COMMENT ON CONSTRAINT comic_drama_production_scope_check ON public.comic_drama_production IS '禁止将画布或其它工作台绑定为漫剧';
COMMENT ON CONSTRAINT comic_drama_production_creation_key ON public.comic_drama_production IS '同一创作者的同一命令只能创建一部剧';
COMMENT ON INDEX public.comic_drama_production_creation_key IS '按属主和命令核对创建回执';
COMMENT ON CONSTRAINT comic_drama_production_version_check ON public.comic_drama_production IS '进度版本从 1 开始';
COMMENT ON CONSTRAINT comic_drama_production_state_check ON public.comic_drama_production IS '进度快照的结构版本';
COMMENT ON CONSTRAINT comic_drama_production_status_check ON public.comic_drama_production IS '允许的制作状态';
COMMENT ON CONSTRAINT comic_drama_production_due_check ON public.comic_drama_production IS '仅运行中的作品可自动推进';
COMMENT ON CONSTRAINT comic_drama_production_command_check ON public.comic_drama_production IS '人工控制命令与摘要必须成对保存';
COMMENT ON INDEX public.idx_comic_drama_production_due IS '只扫描到期的制作步骤，按时间与作品排序并发领取';
