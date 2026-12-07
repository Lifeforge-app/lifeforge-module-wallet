import dayjs from 'dayjs'
import {
  and,
  countDistinct,
  desc,
  eq,
  exists,
  gte,
  ilike,
  inArray,
  lte,
  or,
  sql
} from 'drizzle-orm'
import fs from 'fs'
import z from 'zod'

import type { FileStorage, StagedFile } from '@lifeforge/file-storage'
import {
  type ConvertPDFToImageFunc,
  LocationSchema,
  existsIn
} from '@lifeforge/server-utils'

import forge from '../forge'
import {
  walletAssets,
  walletCategories,
  walletLedgers,
  walletPlatforms,
  walletTransactions,
  walletTransactionsIncomeExpenses,
  walletTransactionsTransfer
} from '../schema.drizzle'
import { RANGE_MODE, resolveDateRange } from '../utils/dateRange'
import {
  EnrichedTransactionOutput,
  enrichedTransactionQuery,
  mapToEnrichedTransaction,
  transactionDto
} from '../utils/enrichedTransaction'
import { getTransactionDetails } from '../utils/transactions'

const MutateTransactionInputSchema = z.union([
  z.object({
    type: z.enum(['income', 'expenses']),
    amount: z.number(),
    date: z.string().optional(),
    particulars: z.string().optional(),
    asset: z.string().optional(),
    category: z.string().optional(),

    platform: z.string().optional(),
    ledgers: z.array(z.string()).optional(),
    location: LocationSchema.optional().nullable()
  }),
  z.object({
    type: z.literal('transfer'),
    amount: z.number(),
    date: z.string().optional(),
    from: z.string(),
    to: z.string()
  })
])

function mapIncomeExpenses(data: z.infer<typeof MutateTransactionInputSchema>) {
  if (data.type === 'transfer') {
    return null
  }

  return {
    particulars: data.particulars ?? '',
    asset: data.asset || null,
    category: data.category || null,
    platform: data.platform || null,
    ledgers: data.ledgers ?? [],
    location_name: data.location?.name ?? '',
    location_coords: {
      lon: data.location?.location.longitude ?? 0,
      lat: data.location?.location.latitude ?? 0
    }
  }
}

async function saveReceipt(
  rawReceipt: StagedFile,
  convertPDFToImage: ConvertPDFToImageFunc,
  storage: FileStorage
): Promise<string> {
  if (rawReceipt.originalName.endsWith('.pdf')) {
    try {
      const image = await convertPDFToImage(rawReceipt.path)

      if (!image) {
        return ''
      }

      const ref = await storage.save({
        file: {
          buffer: Buffer.from(await image.arrayBuffer()),
          originalName: image.name,
          mimeType: image.type
        }
      })

      return ref?.key ?? ''
    } finally {
      await fs.promises.unlink(rawReceipt.path).catch(() => {})
    }
  }

  const ref = await storage.save({ file: rawReceipt })

  return ref?.key ?? ''
}

type WalletDb = Parameters<typeof enrichedTransactionQuery>[0]

type SearchColumn = Parameters<typeof ilike>[0]

const FUZZY_MATCH_THRESHOLD = 0.7

function textMatches(
  column: SearchColumn,
  query: string,
  pattern: string,
  fuzzy: boolean
) {
  return fuzzy
    ? or(
        ilike(column, pattern),
        sql`word_similarity(${query}, ${column}) > ${FUZZY_MATCH_THRESHOLD}`
      )
    : ilike(column, pattern)
}

function buildTransactionSearch(db: WalletDb, rawQuery: string) {
  const query = rawQuery.trim()

  const escapedQuery = query.replace(/[\\%_]/g, '\\$&')
  const pattern = `%${escapedQuery}%`
  const fuzzy = query.length >= 3

  const conditions = [
    textMatches(
      walletTransactionsIncomeExpenses.particulars,
      query,
      pattern,
      fuzzy
    ),
    textMatches(
      walletTransactionsIncomeExpenses.location_name,
      query,
      pattern,
      fuzzy
    ),
    exists(
      db
        .select({ matched: sql`1` })
        .from(walletCategories)
        .where(
          and(
            eq(walletCategories.id, walletTransactionsIncomeExpenses.category),
            textMatches(walletCategories.name, query, pattern, fuzzy)
          )
        )
    ),
    exists(
      db
        .select({ matched: sql`1` })
        .from(walletPlatforms)
        .where(
          and(
            eq(walletPlatforms.id, walletTransactionsIncomeExpenses.platform),
            textMatches(walletPlatforms.name, query, pattern, fuzzy)
          )
        )
    ),
    exists(
      db
        .select({ matched: sql`1` })
        .from(walletAssets)
        .where(
          and(
            or(
              eq(walletAssets.id, walletTransactionsIncomeExpenses.asset),
              eq(walletAssets.id, walletTransactionsTransfer.from),
              eq(walletAssets.id, walletTransactionsTransfer.to)
            ),
            textMatches(walletAssets.name, query, pattern, fuzzy)
          )
        )
    ),
    exists(
      db
        .select({ matched: sql`1` })
        .from(walletLedgers)
        .where(
          and(
            sql`${walletLedgers.id}::text IN (SELECT jsonb_array_elements_text(${walletTransactionsIncomeExpenses.ledgers}))`,
            textMatches(walletLedgers.name, query, pattern, fuzzy)
          )
        )
    )
  ]

  const lowerQuery = query.toLowerCase()

  if (/^(income|expenses?|transfer)$/.test(lowerQuery)) {
    conditions.push(
      sql`${walletTransactions.type}::text ILIKE ${pattern}`,
      sql`${walletTransactionsIncomeExpenses.type}::text ILIKE ${pattern}`
    )
  }

  if (/^\d{4}(-\d{2})?(-\d{2})?$/.test(query)) {
    conditions.push(
      sql`to_char(${walletTransactions.date}, 'YYYY-MM-DD') ILIKE ${pattern}`
    )
  }

  const amountText = query.replace(/^rm\s*/i, '').replace(/,/g, '')

  if (/^\d+(\.\d+)?$/.test(amountText)) {
    const amount = Number(amountText)

    if (
      Number.isFinite(amount) &&
      !(amountText.length === 4 && amount >= 1900 && amount <= 2100)
    ) {
      conditions.push(
        amountText.includes('.')
          ? eq(walletTransactions.amount, amount)
          : and(
              gte(walletTransactions.amount, amount),
              sql`${walletTransactions.amount} < ${amount + 1}`
            )
      )
    }
  }

  return or(...conditions)
}

export const list = forge
  .query({
    description: 'Get paginated wallet transactions',
    input: {
      query: z.object({
        q: z.string().optional(),
        type: z.enum(['income', 'expenses', 'transfer']).optional(),
        category: existsIn(z.string().optional(), walletCategories),
        platform: existsIn(z.string().optional(), walletPlatforms),
        asset: existsIn(z.string().optional(), walletAssets),
        ledger: existsIn(z.string().optional(), walletLedgers),
        inactiveAssets: z.enum(['true', 'false']).optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        range: RANGE_MODE.optional(),
        page: z.string().optional(),
        perPage: z.string().optional()
      })
    },
    output: {
      OK: z.object({
        groups: z.array(
          z.object({
            date: z.string(),
            items: z.array(EnrichedTransactionOutput)
          })
        ),
        page: z.number(),
        perPage: z.number(),
        totalItems: z.number(),
        totalPages: z.number()
      })
    }
  })
  .callback(
    async ({
      db,
      query: {
        q,
        type,
        category,
        platform,
        asset,
        ledger,
        inactiveAssets,
        startDate,
        endDate,
        range,
        page,
        perPage
      },
      response
    }) => {
      const parsedPage = parseInt(page ?? '1', 10) || 1

      const parsedPerPage = parseInt(perPage ?? '25', 10) || 25

      const conditions = []

      if (startDate) {
        conditions.push(
          gte(walletTransactions.date, dayjs(startDate).startOf('day').toDate())
        )
      }

      if (endDate) {
        conditions.push(
          lte(walletTransactions.date, dayjs(endDate).endOf('day').toDate())
        )
      }

      if (range) {
        const dateRange = resolveDateRange(range, startDate, endDate)

        if (dateRange.startDate) {
          conditions.push(
            gte(
              walletTransactions.date,
              dayjs(dateRange.startDate).startOf('day').toDate()
            )
          )
        }

        if (dateRange.endDate) {
          conditions.push(
            lte(
              walletTransactions.date,
              dayjs(dateRange.endDate).endOf('day').toDate()
            )
          )
        }
      }

      if (type === 'transfer') {
        conditions.push(eq(walletTransactions.type, 'transfer'))
      } else if (type === 'income' || type === 'expenses') {
        conditions.push(eq(walletTransactionsIncomeExpenses.type, type))
      }

      if (q) {
        const searchCondition = buildTransactionSearch(db, q)

        if (searchCondition) {
          conditions.push(searchCondition)
        }
      }

      if (category) {
        conditions.push(eq(walletTransactionsIncomeExpenses.category, category))
      }

      if (platform) {
        conditions.push(eq(walletTransactionsIncomeExpenses.platform, platform))
      }

      if (asset) {
        conditions.push(
          or(
            and(
              eq(walletTransactions.type, 'income_expenses'),
              eq(walletTransactionsIncomeExpenses.asset, asset)
            ),
            and(
              eq(walletTransactions.type, 'transfer'),
              or(
                eq(walletTransactionsTransfer.from, asset),
                eq(walletTransactionsTransfer.to, asset)
              )
            )
          )
        )
      }

      if (inactiveAssets === 'true') {
        const inactiveAssetIds = db
          .select({ id: walletAssets.id })
          .from(walletAssets)
          .where(eq(walletAssets.is_inactive, true))

        conditions.push(
          or(
            and(
              eq(walletTransactions.type, 'income_expenses'),
              inArray(walletTransactionsIncomeExpenses.asset, inactiveAssetIds)
            ),
            and(
              eq(walletTransactions.type, 'transfer'),
              or(
                inArray(walletTransactionsTransfer.from, inactiveAssetIds),
                inArray(walletTransactionsTransfer.to, inactiveAssetIds)
              )
            )
          )
        )
      }

      if (ledger) {
        conditions.push(
          sql`jsonb_exists(${walletTransactionsIncomeExpenses.ledgers}, ${ledger})`
        )
      }

      const where = conditions.length > 0 ? and(...conditions) : undefined

      const rows = await enrichedTransactionQuery(db)
        .where(where)
        .orderBy(
          desc(walletTransactions.date),
          desc(walletTransactions.created)
        )
        .limit(parsedPerPage)
        .offset((parsedPage - 1) * parsedPerPage)

      const [totalRow] = await db
        .select({ value: countDistinct(walletTransactions.id) })
        .from(walletTransactions)
        .leftJoin(
          walletTransactionsIncomeExpenses,
          eq(
            walletTransactionsIncomeExpenses.base_transaction,
            walletTransactions.id
          )
        )
        .leftJoin(
          walletTransactionsTransfer,
          eq(walletTransactionsTransfer.base_transaction, walletTransactions.id)
        )
        .where(where)

      const groups = rows
        .map(({ base, sub, transfer, asset, category, platform, ledger }) =>
          mapToEnrichedTransaction(base, sub, transfer, {
            asset,
            category,
            platform,
            ledger
          })
        )
        .reduce<
          {
            date: string
            items: ReturnType<typeof mapToEnrichedTransaction>[]
          }[]
        >((acc, item) => {
          const date = dayjs(item.date).format('YYYY-MM-DD')
          const lastGroup = acc[acc.length - 1]

          if (!lastGroup || lastGroup.date !== date) {
            acc.push({ date, items: [item] })
          } else {
            lastGroup.items.push(item)
          }

          return acc
        }, [])

      return response.ok({
        groups,
        page: parsedPage,
        perPage: parsedPerPage,
        totalItems: totalRow?.value ?? 0,
        totalPages: Math.ceil((totalRow?.value ?? 0) / parsedPerPage)
      })
    }
  )

export const getById = forge
  .query({
    description: 'Get wallet transaction by ID',
    input: {
      query: z.object({ id: forge.existsIn(z.string(), walletTransactions) })
    },
    output: {
      OK: EnrichedTransactionOutput
    }
  })
  .callback(async ({ db, query: { id }, response }) => {
    const [row] = await enrichedTransactionQuery(db).where(
      eq(walletTransactions.id, id)
    )

    if (!row) {
      return response.notFound()
    }

    const { base, sub, transfer, asset, category, platform, ledger } = row

    return response.ok(
      mapToEnrichedTransaction(base, sub, transfer, {
        asset,
        category,
        platform,
        ledger
      })
    )
  })

export const create = forge
  .mutation({
    description: 'Create a new transaction with receipt',
    input: {
      body: MutateTransactionInputSchema
    },
    media: {
      receipt: {
        optional: true
      }
    },
    output: {
      CREATED: transactionDto
    }
  })
  .callback(
    async ({
      db,
      body,
      media: { receipt: rawReceipt },
      core: {
        media: { convertPDFToImage },
        storage
      },
      response
    }) => {
      const receiptKey =
        rawReceipt && typeof rawReceipt !== 'string'
          ? await saveReceipt(rawReceipt, convertPDFToImage, storage)
          : ''

      const [baseTransaction] = await db
        .insert(walletTransactions)
        .values({
          type: body.type === 'transfer' ? 'transfer' : 'income_expenses',
          amount: body.amount,
          date: body.date ? new Date(body.date) : new Date(),
          receipt: receiptKey
        })
        .returning()

      if (!baseTransaction) {
        return response.badRequest('Failed to create transaction')
      }

      if (body.type === 'transfer') {
        await db.insert(walletTransactionsTransfer).values({
          from: body.from || null,
          to: body.to || null,
          base_transaction: baseTransaction.id
        })
      } else {
        await db.insert(walletTransactionsIncomeExpenses).values({
          base_transaction: baseTransaction.id,
          type: body.type,
          ...mapIncomeExpenses(body)!
        })
      }

      const { created, updated, ...transaction } = baseTransaction

      return response.created(transaction)
    }
  )

export const update = forge
  .mutation({
    description: 'Update transaction details',
    input: {
      query: z.object({ id: forge.existsIn(z.string(), walletTransactions) }),
      body: MutateTransactionInputSchema
    },
    media: {
      receipt: {
        optional: true
      }
    },
    output: {
      OK: transactionDto
    }
  })
  .callback(
    async ({
      db,
      query: { id },
      body,
      media: { receipt: rawReceipt },
      core: {
        media: { convertPDFToImage },
        storage
      },
      response
    }) => {
      let receiptUpdate: { receipt?: string } = {}

      if (rawReceipt === 'removed') {
        receiptUpdate = { receipt: '' }
      } else if (rawReceipt && typeof rawReceipt !== 'string') {
        receiptUpdate = {
          receipt: await saveReceipt(rawReceipt, convertPDFToImage, storage)
        }
      }

      const [baseTransaction] = await db
        .update(walletTransactions)
        .set({
          type: body.type === 'transfer' ? 'transfer' : 'income_expenses',
          amount: body.amount,
          date: body.date ? new Date(body.date) : new Date(),
          updated: new Date(),
          ...receiptUpdate
        })
        .where(eq(walletTransactions.id, id))
        .returning()

      if (!baseTransaction) {
        return response.notFound()
      }

      if (body.type === 'transfer') {
        await db
          .delete(walletTransactionsIncomeExpenses)
          .where(eq(walletTransactionsIncomeExpenses.base_transaction, id))

        const existingTransfer = await db.query.transactions_transfer.findFirst(
          {
            where: { base_transaction: id }
          }
        )

        if (existingTransfer) {
          await db
            .update(walletTransactionsTransfer)
            .set({ from: body.from || null, to: body.to || null })
            .where(eq(walletTransactionsTransfer.base_transaction, id))
        } else {
          await db.insert(walletTransactionsTransfer).values({
            base_transaction: id,
            from: body.from || null,
            to: body.to || null
          })
        }
      } else {
        await db
          .delete(walletTransactionsTransfer)
          .where(eq(walletTransactionsTransfer.base_transaction, id))

        const existingIncomeExpenses =
          await db.query.transactions_income_expenses.findFirst({
            where: { base_transaction: id }
          })

        if (existingIncomeExpenses) {
          await db
            .update(walletTransactionsIncomeExpenses)
            .set({ type: body.type, ...mapIncomeExpenses(body)! })
            .where(eq(walletTransactionsIncomeExpenses.base_transaction, id))
        } else {
          await db.insert(walletTransactionsIncomeExpenses).values({
            base_transaction: id,
            type: body.type,
            ...mapIncomeExpenses(body)!
          })
        }
      }

      const { created, updated, ...transaction } = baseTransaction

      return response.ok(transaction)
    }
  )

export const remove = forge
  .mutation({
    description: 'Delete a transaction',
    input: {
      query: z.object({ id: forge.existsIn(z.string(), walletTransactions) })
    },
    output: {
      NO_CONTENT: true
    }
  })
  .callback(async ({ db, query: { id }, response }) => {
    await db.delete(walletTransactions).where(eq(walletTransactions.id, id))

    return response.noContent()
  })

export const scanReceipt = forge
  .mutation({
    description: 'Extract transaction data from receipt using OCR',
    media: {
      file: {
        optional: false
      }
    },
    output: {
      OK: z.object({
        date: z.string(),
        amount: z.number(),
        type: z.enum(['income', 'expenses']),
        category: z.string(),
        platform: z.string().nullable(),
        particulars: z.string(),
        location_coords: z.object({
          lon: z.number(),
          lat: z.number()
        }),
        location_name: z.string(),
        matchedTransactionIds: z.array(z.string())
      })
    }
  })
  .callback(
    async ({
      db,
      media: { file },
      core: {
        media: { convertPDFToImage },
        api: { fetchAI, getAPIKey, searchLocations },
        logging
      },
      response
    }) => {
      if (!file || typeof file === 'string') {
        return response.badRequest('No file uploaded')
      }

      logging.info(`Scanning receipt "${file.originalName}" (${file.mimeType})`)

      if (file.originalName.endsWith('.pdf')) {
        try {
          const image = await convertPDFToImage(file.path)

          if (!image) {
            return response.badRequest('Failed to convert PDF to image')
          }

          const buffer = await image.arrayBuffer()

          fs.writeFileSync('medium/receipt.png', Buffer.from(buffer))
        } finally {
          await fs.promises.unlink(file.path).catch(() => {})
        }
      } else {
        fs.renameSync(file.path, 'medium/receipt.png')
      }

      if (!fs.existsSync('medium/receipt.png')) {
        return response.badRequest('Receipt image not found')
      }

      const base64Image = fs.readFileSync('medium/receipt.png', {
        encoding: 'base64'
      })

      const mimeType = file.originalName.endsWith('.pdf')
        ? 'image/png'
        : file.mimeType

      fs.unlinkSync('medium/receipt.png')

      return response.ok(
        await getTransactionDetails(
          `data:${mimeType};base64,${base64Image}`,
          db,
          fetchAI,
          getAPIKey,
          searchLocations,
          logging
        )
      )
    }
  )

export const createMultiple = forge
  .mutation({
    description: 'Create multiple new transactions',
    input: {
      body: z.object({
        transactions: z.array(MutateTransactionInputSchema)
      })
    },
    output: {
      CREATED: z.null()
    }
  })
  .callback(async ({ db, body: { transactions }, response }) => {
    for (const body of transactions) {
      const [baseTransaction] = await db
        .insert(walletTransactions)
        .values({
          type: body.type === 'transfer' ? 'transfer' : 'income_expenses',
          amount: body.amount,
          date: body.date ? new Date(body.date) : new Date()
        })
        .returning()

      if (!baseTransaction) {
        return response.badRequest('Failed to create transaction')
      }

      if (body.type === 'transfer') {
        await db.insert(walletTransactionsTransfer).values({
          from: body.from || null,
          to: body.to || null,
          base_transaction: baseTransaction.id
        })
      } else {
        await db.insert(walletTransactionsIncomeExpenses).values({
          base_transaction: baseTransaction.id,
          type: body.type,
          ...mapIncomeExpenses(body)!
        })
      }
    }

    return response.created(null)
  })
