import { useModuleTranslation } from '@lifeforge/localization'
import {
  Button,
  MetadataRow,
  ViewImageModal,
  useModalStore
} from '@lifeforge/ui'

import { forgeAPI } from '@/manifest'

import { useTransactionDetails } from '../TransactionDetailsContext'

function ReceiptSection() {
  const transaction = useTransactionDetails()
  const { open } = useModalStore()
  const { t } = useModuleTranslation()

  if (!transaction.receipt) return null

  return (
    <MetadataRow vertical icon="tabler:receipt" label={t('inputs.receipt')}>
      <Button
        icon="tabler:eye"
        variant="secondary"
        width="100%"
        onClick={() => {
          open(ViewImageModal, {
            src: forgeAPI.getMedia({
              key: transaction.receipt || ''
            })
          })
        }}
      >
        View Receipt
      </Button>
    </MetadataRow>
  )
}

export default ReceiptSection
