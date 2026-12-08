"use client";

import { useParams } from "next/navigation";
import { Empty, PageHeader } from "@/components/ui";
import { HR_NAV } from "@/lib/hr-navigation";

/** Itens do RH de etapas futuras: só a descrição do que virá, sem dados de exemplo. */
export default function HrModulePage() {
  const { modulo } = useParams<{ modulo: string }>();
  const item = HR_NAV.find((n) => n.slug === modulo);
  if (!item) return <Empty title="Item não encontrado no menu do RH" />;
  return (
    <>
      <PageHeader title={item.label} subtitle={item.description} />
      <Empty title={`Disponível na Etapa ${item.stage} do módulo RH`}>
        Este item será liberado quando a etapa correspondente for concluída e validada. Nenhum dado de exemplo é
        exibido.
      </Empty>
    </>
  );
}
