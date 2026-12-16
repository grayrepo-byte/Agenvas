CREATE TABLE public.comic_drama_storyboard_import (
    project_id uuid NOT NULL,
    command_id uuid NOT NULL,
    episode_id uuid NOT NULL,
    expected_version bigint NOT NULL CHECK (expected_version > 0),
    storyboard_version bigint NOT NULL CHECK (storyboard_version > 0),
    result_version bigint NOT NULL CHECK (result_version > expected_version),
    PRIMARY KEY (project_id, command_id),
    FOREIGN KEY (project_id, expected_version) REFERENCES public.comic_drama_revision (project_id, version),
    FOREIGN KEY (project_id, storyboard_version) REFERENCES public.storyboard_revision (project_id, version),
    FOREIGN KEY (project_id, result_version) REFERENCES public.comic_drama_revision (project_id, version)
);

COMMENT ON TABLE public.comic_drama_storyboard_import IS '复制已有项目分镜的持久回执，允许断线后核对此次复制';
COMMENT ON COLUMN public.comic_drama_storyboard_import.project_id IS '原分镜与剧集共用的项目';
COMMENT ON COLUMN public.comic_drama_storyboard_import.command_id IS '原始复制命令的幂等标识';
COMMENT ON COLUMN public.comic_drama_storyboard_import.episode_id IS '明确选定的目标剧集';
COMMENT ON COLUMN public.comic_drama_storyboard_import.expected_version IS '受理前的工作台修订';
COMMENT ON COLUMN public.comic_drama_storyboard_import.storyboard_version IS '经预览确认的源分镜板精确修订';
COMMENT ON COLUMN public.comic_drama_storyboard_import.result_version IS '此次操作成功后返回的不可变工作台修订';
COMMENT ON CONSTRAINT comic_drama_storyboard_import_pkey ON public.comic_drama_storyboard_import IS '每项目的分镜复制命令标识唯一';
COMMENT ON INDEX public.comic_drama_storyboard_import_pkey IS '按项目和命令标识读取已有回执';
COMMENT ON CONSTRAINT comic_drama_storyboard_import_project_id_expected_version_fkey ON public.comic_drama_storyboard_import IS '目标修订须与回执同项目';
COMMENT ON CONSTRAINT comic_drama_storyboard_import_project_id_storyboard_versio_fkey ON public.comic_drama_storyboard_import IS '源分镜修订须与目标同项目';
COMMENT ON CONSTRAINT comic_drama_storyboard_import_project_id_result_version_fkey ON public.comic_drama_storyboard_import IS '回执结果须由同项目工作台保存';
COMMENT ON CONSTRAINT comic_drama_storyboard_import_expected_version_check ON public.comic_drama_storyboard_import IS '复制前须持久保存目标剧集';
COMMENT ON CONSTRAINT comic_drama_storyboard_import_storyboard_version_check ON public.comic_drama_storyboard_import IS '源分镜须为已提交修订';
COMMENT ON CONSTRAINT comic_drama_storyboard_import_check ON public.comic_drama_storyboard_import IS '成功复制需要追加新的工作台修订';
CREATE TRIGGER comic_drama_storyboard_import_immutable BEFORE UPDATE OR DELETE ON public.comic_drama_storyboard_import
    FOR EACH ROW EXECUTE FUNCTION public.reject_comic_drama_revision_mutation();
COMMENT ON TRIGGER comic_drama_storyboard_import_immutable ON public.comic_drama_storyboard_import IS '已提交的复制回执只可追加';
