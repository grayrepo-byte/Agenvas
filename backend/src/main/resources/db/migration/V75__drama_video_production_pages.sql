-- The retired still-picture prototype never supplied valid video authorizations.
-- Clear its admission state without editing immutable revisions, assets, or canvas projects.
UPDATE public.comic_drama_production
SET version = version + 1, status = 'IDLE', next_action_at = NULL, last_command = NULL, last_command_hash = NULL,
    state_json = jsonb_build_object(
        'schemaVersion', 1, 'stage', 'STORY', 'basisVersion', state_json -> 'basisVersion',
        'completed', 0, 'total', 0, 'mock', false, 'jobs', '[]'::jsonb, 'runVersion', version + 1,
        'settings', ((state_json -> 'settings') - 'visualMode')
            || '{"aspectRatio":"9:16","shotSeconds":5,"originalAudio":false}'::jsonb)
WHERE state_json -> 'settings' ? 'visualMode';

-- Each sheet has at most 96 individual authorizations. No prompts, API keys, external addresses
-- or provider responses are stored. The execution receipts remain in comic_drama_operation.
CREATE TABLE public.comic_drama_media_page (
    project_id uuid NOT NULL REFERENCES public.comic_drama_production(project_id) ON DELETE CASCADE,
    plan_key varchar(64) NOT NULL,
    item_offset integer NOT NULL,
    token varchar(64) NOT NULL,
    payload jsonb NOT NULL,
    approved boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL,
    CONSTRAINT comic_drama_media_page_pkey PRIMARY KEY (project_id, plan_key, item_offset),
    CONSTRAINT comic_drama_media_page_token UNIQUE (project_id, token),
    CONSTRAINT comic_drama_media_page_offset CHECK (item_offset BETWEEN 0 AND 36000),
    CONSTRAINT comic_drama_media_page_payload CHECK (jsonb_typeof(payload) = 'object'
        AND payload @> '{"schemaVersion":1}'::jsonb AND jsonb_typeof(payload -> 'jobs') = 'array'
        AND jsonb_array_length(payload -> 'jobs') BETWEEN 1 AND 96)
);

COMMENT ON TABLE public.comic_drama_media_page IS '短剧整批媒体授权的有序分页。未批准的试算不能调度';
COMMENT ON COLUMN public.comic_drama_media_page.project_id IS '当前剧的独立授权作用域';
COMMENT ON COLUMN public.comic_drama_media_page.plan_key IS '绑定文稿版本、生产版本和模型选择的摘要';
COMMENT ON COLUMN public.comic_drama_media_page.item_offset IS '本页之前的任务数';
COMMENT ON COLUMN public.comic_drama_media_page.token IS '包含前页及本页逐项冻结报价的摘要';
COMMENT ON COLUMN public.comic_drama_media_page.payload IS '版本化分组任务及回执指针，不存放凭据或模型原文';
COMMENT ON COLUMN public.comic_drama_media_page.approved IS '创作者已确认最终报价，允许按顺序调度';
COMMENT ON COLUMN public.comic_drama_media_page.updated_at IS '试算清理和状态核对时间';
COMMENT ON CONSTRAINT comic_drama_media_page_project_id_fkey ON public.comic_drama_media_page IS '分页仅属于现有独立剧集';
COMMENT ON CONSTRAINT comic_drama_media_page_pkey ON public.comic_drama_media_page IS '同一授权中每个起始位置恰有一页';
COMMENT ON INDEX public.comic_drama_media_page_pkey IS '按剧和授权顺序领取';
COMMENT ON CONSTRAINT comic_drama_media_page_token ON public.comic_drama_media_page IS '同一剧内摘要唯一';
COMMENT ON INDEX public.comic_drama_media_page_token IS '按签收摘要核对上一页';
COMMENT ON CONSTRAINT comic_drama_media_page_offset ON public.comic_drama_media_page IS '每剧最多 100 集，每集最多 60 个镜头和 300 句配音';
COMMENT ON CONSTRAINT comic_drama_media_page_payload ON public.comic_drama_media_page IS '限定单次调度的任务数及内容版本';
