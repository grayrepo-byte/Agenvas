CREATE TABLE public.comic_drama_workbench (
    project_id uuid PRIMARY KEY REFERENCES public.project(id),
    current_version bigint NOT NULL CHECK (current_version > 0)
);

CREATE TABLE public.comic_drama_revision (
    project_id uuid NOT NULL REFERENCES public.comic_drama_workbench(project_id),
    version bigint NOT NULL CHECK (version > 0),
    content_json jsonb NOT NULL CHECK (jsonb_typeof(content_json) = 'object'
        AND content_json @> '{"schemaVersion":1}'::jsonb),
    created_at timestamptz NOT NULL,
    PRIMARY KEY (project_id, version)
);

CREATE TABLE public.comic_drama_chapter_revision (
    project_id uuid NOT NULL REFERENCES public.comic_drama_workbench(project_id),
    chapter_id uuid NOT NULL,
    version bigint NOT NULL CHECK (version > 0),
    title text NOT NULL,
    body text NOT NULL,
    source_version_id uuid,
    PRIMARY KEY (project_id, chapter_id, version)
);

COMMENT ON TABLE public.comic_drama_workbench IS '项目漫剧工作台及当前修订指针';
COMMENT ON COLUMN public.comic_drama_workbench.project_id IS '工作台的所属项目';
COMMENT ON COLUMN public.comic_drama_workbench.current_version IS '当前修订序号和保存 CAS 版本';
COMMENT ON CONSTRAINT comic_drama_workbench_pkey ON public.comic_drama_workbench IS '每项目一张漫剧工作台';
COMMENT ON INDEX public.comic_drama_workbench_pkey IS '按项目定位唯一工作台';
COMMENT ON CONSTRAINT comic_drama_workbench_project_id_fkey ON public.comic_drama_workbench IS '工作台须属于现存项目';
COMMENT ON CONSTRAINT comic_drama_workbench_current_version_check ON public.comic_drama_workbench IS '持久工作台从第一版开始';
COMMENT ON TABLE public.comic_drama_revision IS '追加式工作台修订，记录分集、场次、镜头、台词和剪辑草稿';
COMMENT ON COLUMN public.comic_drama_revision.project_id IS '修订所属的项目工作台';
COMMENT ON COLUMN public.comic_drama_revision.version IS '项目内递增修订序号';
COMMENT ON COLUMN public.comic_drama_revision.content_json IS '固定创作内容、章节版本及所选素材版本';
COMMENT ON COLUMN public.comic_drama_revision.created_at IS '修订创建时间';
COMMENT ON CONSTRAINT comic_drama_revision_pkey ON public.comic_drama_revision IS '每项目的工作台修订序号唯一';
COMMENT ON INDEX public.comic_drama_revision_pkey IS '读取精确修订及可分页的修订历史';
COMMENT ON CONSTRAINT comic_drama_revision_project_id_fkey ON public.comic_drama_revision IS '修订须属于现存工作台';
COMMENT ON CONSTRAINT comic_drama_revision_version_check ON public.comic_drama_revision IS '不可变修订从版本 1 开始';
COMMENT ON CONSTRAINT comic_drama_revision_content_json_check ON public.comic_drama_revision IS '现行创作正文由版本 1 的 JSON Schema 描述';
COMMENT ON TABLE public.comic_drama_chapter_revision IS '不可变原文章节版本，供来源区间和历史修订准确回溯';
COMMENT ON COLUMN public.comic_drama_chapter_revision.project_id IS '章节所属项目工作台';
COMMENT ON COLUMN public.comic_drama_chapter_revision.chapter_id IS '章节稳定身份';
COMMENT ON COLUMN public.comic_drama_chapter_revision.version IS '章节内容版本序号';
COMMENT ON COLUMN public.comic_drama_chapter_revision.title IS '原文章节标题';
COMMENT ON COLUMN public.comic_drama_chapter_revision.body IS '对应版本的完整章节正文';
COMMENT ON COLUMN public.comic_drama_chapter_revision.source_version_id IS '导入时选定的项目文字版本，手工输入时为空';
COMMENT ON CONSTRAINT comic_drama_chapter_revision_pkey ON public.comic_drama_chapter_revision IS '章节在项目下的修订序号唯一';
COMMENT ON INDEX public.comic_drama_chapter_revision_pkey IS '按项目和章节读取精确或最近一次正文';
COMMENT ON CONSTRAINT comic_drama_chapter_revision_project_id_fkey ON public.comic_drama_chapter_revision IS '章节修订须属于现存工作台';
COMMENT ON CONSTRAINT comic_drama_chapter_revision_version_check ON public.comic_drama_chapter_revision IS '不可变正文修订从版本 1 开始';

CREATE FUNCTION public.reject_comic_drama_revision_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'comic drama revisions are immutable';
END;
$$;
COMMENT ON FUNCTION public.reject_comic_drama_revision_mutation() IS '保护漫剧及原文修订历史';

CREATE TRIGGER comic_drama_revision_immutable BEFORE UPDATE OR DELETE ON public.comic_drama_revision
    FOR EACH ROW EXECUTE FUNCTION public.reject_comic_drama_revision_mutation();
COMMENT ON TRIGGER comic_drama_revision_immutable ON public.comic_drama_revision IS '已保存漫剧修订只可追加';
CREATE TRIGGER comic_drama_chapter_revision_immutable BEFORE UPDATE OR DELETE ON public.comic_drama_chapter_revision
    FOR EACH ROW EXECUTE FUNCTION public.reject_comic_drama_revision_mutation();
COMMENT ON TRIGGER comic_drama_chapter_revision_immutable ON public.comic_drama_chapter_revision IS '已保存原文章节版本只可追加';
