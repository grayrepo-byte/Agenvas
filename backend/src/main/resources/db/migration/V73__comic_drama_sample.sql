CREATE TABLE public.comic_drama_sample (
    project_id uuid NOT NULL,
    command_id uuid NOT NULL,
    request_fingerprint varchar(64) NOT NULL,
    result_version bigint NOT NULL,
    CONSTRAINT comic_drama_sample_pkey PRIMARY KEY (project_id),
    CONSTRAINT comic_drama_sample_result_fk FOREIGN KEY (project_id, result_version)
        REFERENCES public.comic_drama_revision (project_id, version),
    CONSTRAINT comic_drama_sample_fingerprint_check CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

COMMENT ON TABLE public.comic_drama_sample IS '示例漫剧安装回执，固定同项目的本地合成素材和创作修订';
COMMENT ON COLUMN public.comic_drama_sample.project_id IS '安装示例的独立项目';
COMMENT ON COLUMN public.comic_drama_sample.command_id IS '原始示例安装命令的幂等标识';
COMMENT ON COLUMN public.comic_drama_sample.request_fingerprint IS '原始本地化剧本请求的固定摘要';
COMMENT ON COLUMN public.comic_drama_sample.result_version IS '首次成功安装后返回的精确工作台修订';
COMMENT ON CONSTRAINT comic_drama_sample_pkey ON public.comic_drama_sample IS '只允许在空工作台成功安装一次示例';
COMMENT ON INDEX public.comic_drama_sample_pkey IS '按项目精确读取已安装示例的回执';
COMMENT ON CONSTRAINT comic_drama_sample_result_fk ON public.comic_drama_sample IS '示例回执只能引用同项目已提交的工作台修订';
COMMENT ON CONSTRAINT comic_drama_sample_fingerprint_check ON public.comic_drama_sample IS '幂等请求摘要固定采用 SHA-256 十六进制表示';

CREATE TRIGGER comic_drama_sample_immutable BEFORE UPDATE OR DELETE ON public.comic_drama_sample
    FOR EACH ROW EXECUTE FUNCTION public.reject_comic_drama_revision_mutation();
COMMENT ON TRIGGER comic_drama_sample_immutable ON public.comic_drama_sample IS '已保存示例回执只可追加';
