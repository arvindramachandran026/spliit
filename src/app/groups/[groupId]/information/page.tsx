import { redirect } from 'next/navigation'

/** The Information tab is gone, but links to it are still around. */
export default async function InformationPage({
  params,
}: {
  params: Promise<{ groupId: string }>
}) {
  const { groupId } = await params
  redirect(`/groups/${groupId}/expenses`)
}
