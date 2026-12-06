-- Independent audit of 1.2, P2: a model could be chosen per task for only two tasks (assistant,
-- datasheet comparison); every other call took the default model. Each model-based feature is now
-- its own task, so that a deployment may route it to the model its bench chose (R1a). Settings
-- saved before keep their meaning: a task with no override uses the default model.

alter type public.model_task add value if not exists 'reply_proposal';
alter type public.model_task add value if not exists 'requirement_extraction';
alter type public.model_task add value if not exists 'note_inventory';
alter type public.model_task add value if not exists 'piece_classification';
alter type public.model_task add value if not exists 'interface_proposal';
