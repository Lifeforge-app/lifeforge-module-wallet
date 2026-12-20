import { useModuleTranslation } from '@lifeforge/localization'
import { Flex, Icon, MetadataRow, Text } from '@lifeforge/ui'

import { useTransactionDetails } from '../TransactionDetailsContext'

function TransactionTypeSection() {
  const transaction = useTransactionDetails()
  const { t } = useModuleTranslation()

  return (
    <MetadataRow icon="tabler:exchange" label={t('inputs.transactionType')}>
      <Flex align="center" gap="xs">
        <Icon
          color={
            transaction.type === 'income'
              ? 'green-500'
              : transaction.type === 'expenses'
                ? 'red-500'
                : 'blue-500'
          }
          icon={
            {
              income: 'tabler:login-2',
              expenses: 'tabler:logout',
              transfer: 'tabler:arrows-exchange'
            }[transaction.type]
          }
        />
        <Text>
          {transaction.type.charAt(0).toUpperCase() + transaction.type.slice(1)}
        </Text>
      </Flex>
    </MetadataRow>
  )
}

export default TransactionTypeSection
