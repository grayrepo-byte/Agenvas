COMMENT ON INDEX public.comic_drama_operation_pkey IS '按项目和命令标识定位已受理的短剧操作，保证重复提交幂等。';
COMMENT ON INDEX public.comic_drama_operation_task_key IS '按任务标识唯一定位对应的短剧操作，防止同一任务重复绑定。';
