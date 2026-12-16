CREATE TABLE comic_drama_operation (
    project_id uuid NOT NULL,
    id uuid NOT NULL,
    kind varchar(24) NOT NULL,
    episode_id uuid,
    target_id uuid,
    basis_version bigint NOT NULL,
    request_fingerprint varchar(64) NOT NULL,
    task_id uuid NOT NULL,
    created_at timestamptz NOT NULL,
    CONSTRAINT comic_drama_operation_pkey PRIMARY KEY (project_id, id),
    CONSTRAINT comic_drama_operation_task_key UNIQUE (task_id),
    CONSTRAINT comic_drama_operation_basis_fk FOREIGN KEY (project_id, basis_version)
        REFERENCES comic_drama_revision (project_id, version),
    CONSTRAINT comic_drama_operation_task_fk FOREIGN KEY (project_id, task_id) REFERENCES task (project_id, id),
    CONSTRAINT comic_drama_operation_kind_check
        CHECK (kind IN ('ANALYSIS', 'OUTLINE', 'SCRIPT', 'STORYBOARD', 'EXPORT', 'KEYFRAME', 'VIDEO', 'DUBBING')),
    CONSTRAINT comic_drama_operation_episode_check CHECK (kind IN ('ANALYSIS', 'OUTLINE') OR episode_id IS NOT NULL),
    CONSTRAINT comic_drama_operation_basis_check CHECK (basis_version >= 1)
);

CREATE INDEX idx_comic_drama_operation_recent ON comic_drama_operation (project_id, created_at DESC, id DESC);

COMMENT ON TABLE comic_drama_operation IS '漫剧工作台的命令回执：把已受理的现有 Task 关联到固定创作修订。';
COMMENT ON COLUMN comic_drama_operation.project_id IS '项目身份。';
COMMENT ON COLUMN comic_drama_operation.id IS '项目内的幂等命令身份。';
COMMENT ON COLUMN comic_drama_operation.kind IS '工作台操作。';
COMMENT ON COLUMN comic_drama_operation.episode_id IS '所属剧集，跨集大纲操作可以为空。';
COMMENT ON COLUMN comic_drama_operation.target_id IS '指定场次、镜头或台词的业务身份。';
COMMENT ON COLUMN comic_drama_operation.basis_version IS '受理时的工作台修订版本。';
COMMENT ON COLUMN comic_drama_operation.request_fingerprint IS '规范化命令的 SHA-256 摘要。';
COMMENT ON COLUMN comic_drama_operation.task_id IS '状态和结果来自此持久 Task。';
COMMENT ON COLUMN comic_drama_operation.created_at IS '首次受理时间。';
COMMENT ON INDEX idx_comic_drama_operation_recent IS '按项目倒序读取漫剧工作台命令历史。';
COMMENT ON CONSTRAINT comic_drama_operation_pkey ON comic_drama_operation IS '同项目内一个固定命令只受理一次。';
COMMENT ON CONSTRAINT comic_drama_operation_task_key ON comic_drama_operation IS '每个现有任务绑定一条工作台命令。';
COMMENT ON CONSTRAINT comic_drama_operation_basis_fk ON comic_drama_operation IS '工作台命令引用同项目的精确创作修订。';
COMMENT ON CONSTRAINT comic_drama_operation_task_fk ON comic_drama_operation IS '工作台命令引用同项目的已受理任务。';
COMMENT ON CONSTRAINT comic_drama_operation_kind_check ON comic_drama_operation IS '仅保存已定义的业务操作。';
COMMENT ON CONSTRAINT comic_drama_operation_episode_check ON comic_drama_operation IS '除全剧分集大纲外，任务必须绑定一集。';
COMMENT ON CONSTRAINT comic_drama_operation_basis_check ON comic_drama_operation IS '任务只能冻结已保存的修订。';
