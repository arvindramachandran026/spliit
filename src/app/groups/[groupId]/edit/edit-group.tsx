'use client'

import { TabLoading } from '@/app/groups/[groupId]/tab-loading'
import { GroupForm } from '@/components/group-form'
import { RuntimeFeatureFlags } from '@/lib/featureFlags'
import { trpc } from '@/trpc/client'
import { useCurrentGroup } from '../current-group-context'

export const EditGroup = ({
  runtimeFeatureFlags,
}: {
  runtimeFeatureFlags: RuntimeFeatureFlags
}) => {
  const { groupId } = useCurrentGroup()
  const { data, isLoading } = trpc.groups.getDetails.useQuery({ groupId })
  const { mutateAsync } = trpc.groups.update.useMutation()
  const utils = trpc.useUtils()

  if (isLoading) return <TabLoading />

  return (
    <GroupForm
      group={data?.group}
      onSubmit={async (
        groupFormValues,
        participantId,
        removedParticipantIds,
      ) => {
        const { group } = await mutateAsync({
          groupId,
          participantId,
          groupFormValues,
          removedParticipantIds,
        })
        await utils.groups.invalidate()
        return group
      }}
      protectedParticipantIds={data?.participantsWithExpenses}
      enableGroupDeletion={runtimeFeatureFlags.enableGroupDeletion}
    />
  )
}
