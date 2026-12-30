import { updateGroup } from '@/lib/api'
import { groupFormSchema } from '@/lib/schemas'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

export const updateGroupProcedure = baseProcedure
  .input(
    z.object({
      groupId: z.string().min(1),
      groupFormValues: groupFormSchema,
      participantId: z.string().optional(),
      removedParticipantIds: z.array(z.string().max(64)).max(1_000).optional(),
    }),
  )
  .mutation(
    async ({
      input: { groupId, groupFormValues, participantId, removedParticipantIds },
    }) => ({
      group: await updateGroup(
        groupId,
        groupFormValues,
        participantId,
        removedParticipantIds,
      ),
    }),
  )
