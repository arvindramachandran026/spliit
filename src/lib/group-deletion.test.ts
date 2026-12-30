import { purgeScheduledGroups } from './group-deletion'
import { prisma } from './prisma'

const mockSend = jest.fn()
jest.mock('@aws-sdk/client-s3', () => ({
  DeleteObjectCommand: class {
    constructor(public input: unknown) {}
  },
  S3Client: class {
    send = mockSend
  },
}))
jest.mock('./env', () => ({ env: {} }))
jest.mock('./uploaded-image-url', () => ({
  getUploadKeyFromUrl: (url: string) =>
    url.startsWith('ours/') ? url.slice(5) : null,
}))
jest.mock('./prisma', () => {
  // Each query is only described, so that the transaction shows their order.
  const query = (name: string) =>
    jest.fn((args: unknown) => ({ name, args }) as never)
  return {
    prisma: {
      $transaction: jest.fn(),
      expense: { deleteMany: query('expense.deleteMany') },
      expenseDocument: {
        findMany: jest.fn(),
        deleteMany: query('expenseDocument.deleteMany'),
      },
      group: { findMany: jest.fn(), delete: query('group.delete') },
    },
  }
})

const now = new Date('2026-12-01T00:00:00.000Z')

describe('purgeScheduledGroups', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest
      .mocked(prisma.group.findMany)
      .mockResolvedValue([{ id: 'group-1' }, { id: 'group-2' }] as never)
    jest.mocked(prisma.expenseDocument.findMany).mockResolvedValue([
      { id: 'document-1', url: 'ours/a.jpg' },
      { id: 'document-2', url: 'elsewhere/b.jpg' },
    ] as never)
    jest.mocked(prisma.$transaction).mockResolvedValue([] as never)
  })

  it('deletes the expenses before the group, in a single transaction', async () => {
    expect(await purgeScheduledGroups(now)).toEqual({
      purgedGroupIds: ['group-1', 'group-2'],
      failedGroupIds: [],
    })

    expect(prisma.$transaction).toHaveBeenCalledTimes(2)
    // Every query is limited to the group, and still depends on its deletion
    // date: a group restored meanwhile makes the last one fail, which undoes
    // the others.
    expect(jest.mocked(prisma.$transaction).mock.calls[0][0]).toEqual([
      {
        name: 'expenseDocument.deleteMany',
        args: { where: { id: { in: ['document-1', 'document-2'] } } },
      },
      {
        name: 'expense.deleteMany',
        args: {
          where: { groupId: 'group-1', group: { deleteAt: { lte: now } } },
        },
      },
      {
        name: 'group.delete',
        args: { where: { id: 'group-1', deleteAt: { lte: now } } },
      },
    ])
  })

  it('deletes only our own files, before the rows', async () => {
    jest
      .mocked(prisma.group.findMany)
      .mockResolvedValue([{ id: 'group-1' }] as never)
    await purgeScheduledGroups(now)
    expect(mockSend.mock.calls.map(([{ input }]) => input.Key)).toEqual([
      'a.jpg',
    ])
    expect(mockSend.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(prisma.$transaction).mock.invocationCallOrder[0],
    )
  })

  it('reports a group that fails, and goes on with the others', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    jest
      .mocked(prisma.$transaction)
      .mockRejectedValueOnce(new Error('No record was found for a delete'))
    expect(await purgeScheduledGroups(now)).toEqual({
      purgedGroupIds: ['group-2'],
      failedGroupIds: ['group-1'],
    })
    error.mockRestore()
  })
})
