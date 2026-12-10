// src/lib/financing-fields.ts
// Catálogo oficial de campos, opções, máscaras e validação da Etapa 2 do financiamento Benavera.

export type Stage2Status = 'NOT_REQUESTED' | 'PENDING' | 'SUBMITTED' | 'APPROVED';

export type CreditModality = 'CLT_CONSIGNADO_FGTS_INSS' | 'CREDITO_PESSOAL_CONTA_LUZ';

export interface CreditModalityOption {
  value: CreditModality;
  label: string;
  shortLabel: string;
  icon: string;
  description: string;
  badgeColor: string;
  badgeBg: string;
  badgeBorder: string;
}

export const CREDIT_MODALITY_OPTIONS: readonly CreditModalityOption[] = [
  {
    value: 'CLT_CONSIGNADO_FGTS_INSS',
    label: 'Crédito CLT / Consignado / FGTS / INSS',
    shortLabel: 'CLT / Consignado / FGTS / INSS',
    icon: '💼',
    description: 'Para trabalhadores CLT, aposentados ou pensionistas INSS, servidores ou antecipação do Saque-Aniversário FGTS.',
    badgeColor: '#4338ca',
    badgeBg: '#eef2ff',
    badgeBorder: '#c7d2fe',
  },
  {
    value: 'CREDITO_PESSOAL_CONTA_LUZ',
    label: 'Crédito Pessoal na Conta de Luz',
    shortLabel: 'Crédito Pessoal (Conta de Luz)',
    icon: '⚡',
    description: 'Crédito pessoal com pagamento das parcelas diretamente na fatura de energia elétrica.',
    badgeColor: '#b45309',
    badgeBg: '#fffbeb',
    badgeBorder: '#fcd34d',
  },
] as const;

const CREDIT_MODALITY_MAP = new Map<string, CreditModalityOption>(
  CREDIT_MODALITY_OPTIONS.map(o => [o.value, o])
);

export function normalizeCreditModality(raw: unknown): CreditModality | null {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'CLT_CONSIGNADO_FGTS_INSS' || s === 'CREDITO_PESSOAL_CONTA_LUZ') {
    return s;
  }
  return null;
}

export function getCreditModalityInfo(raw: unknown): CreditModalityOption | null {
  const norm = normalizeCreditModality(raw);
  return norm ? CREDIT_MODALITY_MAP.get(norm) || null : null;
}

export function getCreditModalityLabel(raw: unknown): string {
  return getCreditModalityInfo(raw)?.label || 'Não informada';
}

export interface Stage1BasicData {
  creditModality: CreditModality;
  cpfCnpj: string;
  nome: string;
  dataNascimento: string; // YYYY-MM-DD
  celular: string;
  email: string;
  cep: string;
  logradouro: string;
  numero: string;
  bairro: string;
  complemento: string;
  cidade: string;
  estado: string;
}

export const SEXO_OPTIONS = ['MASCULINO', 'FEMININO'] as const;
export type SexoOption = (typeof SEXO_OPTIONS)[number];

export const ESTADO_CIVIL_OPTIONS = [
  'CASADO(A)',
  'DIVORCIADO(A)',
  'SOLTEIRO(A)',
  'VIUVO(A)',
  'NÃO DEFINIDO',
  'DESQUITADO(A)',
  'OUTROS',
  'UNIÃO ESTÁVEL',
  'SEPARADO JUDICIALMENTE',
] as const;
export type EstadoCivilOption = (typeof ESTADO_CIVIL_OPTIONS)[number];

export const NACIONALIDADE_OPTIONS = ['BRASILEIRA', 'ESTRANGEIRA'] as const;
export type NacionalidadeOption = (typeof NACIONALIDADE_OPTIONS)[number];

export const ALFABETIZADO_OPTIONS = ['SIM', 'NÃO'] as const;
export type AlfabetizadoOption = (typeof ALFABETIZADO_OPTIONS)[number];

export const UF_OPTIONS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR',
  'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
] as const;
export type UfOption = (typeof UF_OPTIONS)[number];

export const TIPO_REFERENCIA_OPTIONS = [
  'AMIGO(A)',
  'CLIENTE',
  'COMERCIAL',
  'ESPOSO(A)',
  'FILHO(A)',
  'IRMÃO(A)',
  'MÃE',
  'OUTROS',
  'PAI',
  'SOGRA',
  'SOGRO',
  'VIZINHO(A)',
] as const;
export type TipoReferenciaOption = (typeof TIPO_REFERENCIA_OPTIONS)[number];

export const VINCULO_OCUPACAO_OPTIONS = [
  'CLT / ASSALARIADO',
  'AUTÔNOMO / PROFISSIONAL LIBERAL',
  'EMPRESÁRIO / SÓCIO',
  'SERVIDOR PÚBLICO',
  'APOSENTADO / PENSIONISTA',
  'ESTUDANTE',
  'OUTROS',
] as const;
export type VinculoOcupacaoOption = (typeof VINCULO_OCUPACAO_OPTIONS)[number];

export const ORGAO_EMISSOR_OPTIONS = [
  'ABNC - ACADEMIA BRASILEIRA DE NEUROCIRURGIA',
  'AGU - ADVOCACIA-GERAL DA UNIÃO',
  'ANAC - AGÊNCIA NACIONAL DE AVIAÇÃO CIVIL',
  'CAER - CLUBE DE AERONÁUTICA',
  'CAU - CONSELHO DE ARQUITETURA E URBANISMO',
  'CBM - CORPO DE BOMBEIRO MILITAR',
  'CFA - CONSELHO FEDERAL ADMINISTRAÇÃO',
  'CFB - CONSELHO FEDERAL DE BIBLIOTECONOMIA',
  'CFBIO - CONSELHO FEDERAL DE BIOLOGIA',
  'CFBM - CONSELHO FEDERAL DE BIOMEDICINA',
  'CFC - CONSELHO FEDERAL DE CONTABILIDADE',
  'CFESS - CONSELHO FEDERAL DE SERVIÇO SOCIAL',
  'CFF - CONSELHO REGIONAL DE FARMÁCIA',
  'CFFA - CONSELHO FEDERAL DE FONOAUDIOLOGIA',
  'CFM - CONSELHO FEDERAL DE MEDICINA',
  'CFMV - CONSELHO FEDERAL DE MEDICINA VETERINÁRIA',
  'CFN - CONSELHO FEDERAL DE NUTRIÇÃO',
  'CFO - CONSELHO FEDERAL DE ODONTOLOGIA',
  'CFP - CONSELHO FEDERAL DE PSICOLOGIA',
  'CFQ - CONSELHO REGIONAL DE QUÍMICA',
  'CFT - CONSELHO FEDERAL DOS TÉCNICOS INDUSTRIAIS',
  'CFTA - CONSELHO FEDERAL DOS TÉCNICOS AGRÍCOLAS',
  'CGPI - COORDENAÇÃO GERAL DE PRIVILÉGIOS E IMUNIDADES',
  'CGPMAF - COORDENADORIA GERAL DE POLÍCIA MARÍTIMA, AERONÁUTICA E DE FRONTEIRAS',
  'CIPC - CENTRO DE INTELIGÊNCIA DA POLÍCIA CIVIL',
  'CNIG - CONSELHO NACIONAL DE IMIGRAÇÃO',
  'CNT - CONFEDERAÇÃO NACIONAL DO TRANSPORTE',
  'CNTV - CONFEDERAÇÃO NACIONAL DE VIGILANTES & PRESTADORES DE SERVIÇOS',
  'COFECI - CONSELHO FEDERAL DE CORRETORES DE IMÓVEIS',
  'COFECON - CONSELHO FEDERAL DE ECONOMIA',
  'COFEM - CONSELHO FEDERAL DE MUSEOLOGIA',
  'COFEN - CONSELHO FEDERAL DE ENFERMAGEM',
  'COFFITO - CONSELHO REGIONAL DE FISIOTERAPIA E TERAPIA OCUPACIONAL',
  'COMAER - COMANDO DA AERONÁUTICA',
  'CONFE - CONSELHO FEDERAL DE ESTATÍSTICA',
  'CONFEA - CONSELHO FEDERAL DE ENGENHARIA E AGRONOMIA',
  'CONFEF - CONSELHO FEDERAL DE EDUCAÇÃO FÍSICA',
  'CONFERE - CONSELHO FEDERAL DOS REPRESENTANTES COMERCIAIS',
  'CONRE - CONSELHO REGIONAL DE ESTATÍSTICA',
  'CONRERP - CONSELHO FEDERAL DE PROFISSIONAIS DE RELAÇÕES PÚBLICAS',
  'CORE - CONSELHO REGIONAL DOS REPRESENTANTES COMERCIAIS',
  'CORECON - CONSELHO REGIONAL DE ECONOMIA',
  'COREM - CONSELHO REGIONAL DE MUSEOLOGIA',
  'COREN - CONSELHO REGIONAL DE ENFERMAGEM',
  'CRA - CONSELHO REGIONAL DE ADMINISTRAÇÃO',
  'CRAS - CENTRO DE REFERÊNCIA DE ASSISTÊNCIA SOCIAL',
  'CRB - CONSELHO REGIONAL DE BIBLIOTECONOMIA',
  'CRBIO - CONSELHO REGIONAL DE BIOLOGIA',
  'CRBM - CONSELHO REGIONAL DE BIOMEDICINA',
  'CRC - CONSELHO REGIONAL DE CONTABILIDADE',
  'CREA - CONSELHO REGIONAL DE ENGENHARIA E AGRONOMIA',
  'CRECI - CONSELHO REGIONAL DE CORRETORES DE IMÓVEIS',
  'CREF - CONSELHO REGIONAL DE EDUCAÇÃO FÍSICA',
  'CREFITO - CONSELHO REGIONAL DE FISIOTERAPIA E TERAPIA OCUPACIONAL',
  'CRESS - CONSELHO REGIONAL DE SERVIÇO SOCIAL',
  'CRF - CONSELHO REGIONAL DE FARMÁCIA',
  'CRFA - CONSELHO REGIONAL DE FONOAUDIOLOGIA',
  'CRM - CONSELHO REGIONAL DE MEDICINA',
  'CRMV - CONSELHO REGIONAL DE MEDICINA VETERINÁRIA',
  'CRN - CONSELHO REGIONAL DE NUTRIÇÃO',
  'CRO - CONSELHO REGIONAL DE ODONTOLOGIA',
  'CRP - CONSELHO REGIONAL DE PSICOLOGIA',
  'CRPRE - CONSELHO REGIONAL DE PROFISSIONAIS DE RELAÇÕES PÚBLICAS',
  'CRQ - CONSELHO REGIONAL DE QUÍMICA',
  'CRT - CONSELHO REGIONAL DOS TÉCNICOS INDUSTRIAIS',
  'CRTA - CONSELHO REGIONAL DE TÉCNICOS DE ADMINISTRAÇÃO',
  'CTPS - CARTEIRA DE TRABALHO E PREVIDÊNCIA SOCIAL',
  'CV - CARTÓRIO CIVIL',
  'DELEMIG - DELEGACIA DE POLÍCIA DE IMIGRAÇÃO',
  'DETRAN - DEPARTAMENTO ESTADUAL DE TRÂNSITO',
  'DGPC - DIRETORIA GERAL DA POLÍCIA CIVIL',
  'DIC - DIRETORIA DE IDENTIFICAÇÃO CIVIL',
  'DICC - DIRETORIA DE IDENTIFICAÇÃO CIVIL E CRIMINAL',
  'DIREX - DIRETORIA EXECUTIVA',
  'DPF - DEPARTAMENTO DE POLÍCIA FEDERAL',
  'DPMAF - DIVISÃO DE POLÍCIA MARÍTIMA, AÉREA E DE FRONTEIRAS',
  'DPT - DEPARTAMENTO DE POLÍCIA TÉCNICA GERAL',
  'DPTC - DEPARTAMENTO DE POLÍCIA TÉCNICO CIENTÍFICA',
  'DREX - DELEGACIA REGIONAL EXECUTIVA',
  'DRT - DELEGACIA REGIONAL DO TRABALHO',
  'EB - EXÉRCITO BRASILEIRO',
  'FAB - FORÇA AÉREA BRASILEIRA',
  'FENAJ - FEDERAÇÃO NACIONAL DOS JORNALISTAS',
  'FGTS - FUNDO DE GARANTIA DO TEMPO DE SERVIÇO',
  'FIPE - FUNDAÇÃO INSTITUTO DE PESQUISAS ECONÔMICAS',
  'FLS - FUNDAÇÃO LYNDOLPHO SILVA',
  'FUNAI - FUNDAÇÃO NACIONAL DO ÍNDIO',
  'GEJSP - GERÊNCIA DE ESTADO DE JUSTIÇA, SEGURANÇA PÚBLICA E CIDADANIA',
  'GEJSPC - GERÊNCIA DE ESTADO DE JUSTIÇA, SEGURANÇA PÚBLICA E CIDADANIA',
  'GEJUSPC - GERÊNCIA DE ESTADO DE JUSTIÇA, SEGURANÇA PÚBLICA E CIDADANIA',
  'GESP - GERÊNCIA DE ESTADO DE SEGURANÇA PÚBLICA',
  'GOVGO - GOVERNO DO ESTADO DE GOIÁS',
  'I CLA - CARTEIRA DE IDENTIDADE CLASSISTA',
  'ICP - INSTITUTO DE POLÍCIA CIENTÍFICA',
  'IDAMP - INSTITUTO DE IDENTIFICAÇÃO DR. AROLDO MENDES PAIVA',
  'IFP - INSTITUTO FÉLIX PACHECO',
  'IGP - INSTITUTO GERAL DE PERÍCIAS',
  'IIACM - INSTITUTO DE IDENTIFICAÇÃO ADERSON CONCEIÇÃO DE MELO',
  'IICC - INSTITUTO DE IDENTIFICAÇÃO CIVIL E CRIMINAL',
  'IICCECF - INSTITUTO DE IDENTIFICAÇÃO CIVIL E CRIMINAL ENGRÁCIA DA COSTA FRANCISCO',
  'IICM - INSTITUTO DE IDENTIFICAÇÃO CARLOS MENEZES',
  'IIGP - INSTITUTO DE IDENTIFICAÇÃO GONÇALO PEREIRA',
  'IIJDM - INSTITUTO DE IDENTIFICAÇÃO JOÃO DE DEUS MARTINS',
  'IIPC - INSTITUTO DE IDENTIFICAÇÃO DA POLÍCIA CIVIL',
  'IIPC - INSTITUTO DE IDENTIFICAÇÃO PEDRO MELLO',
  'IIRGD - INSTITUTO DE IDENTIFICAÇÃO RICARDO GUMBLETON DAUNT',
  'IIRHM - INSTITUTO DE IDENTIFICAÇÃO RAIMUNDO HERMÍNIO DE MELO',
  'IITB - INSTITUTO DE IDENTIFICAÇÃO TAVARES BURIL',
  'IML - INSTITUTO MÉDICO-LEGAL',
  'INI - INSTITUTO NACIONAL DE IDENTIFICAÇÃO',
  'IPF - INSTITUTO PEREIRA FAUSTINO',
  'ITCP - INSTITUTO TÉCNICO-CIENTÍFICO DE PERÍCIA',
  'ITEP - INSTITUTO TÉCNICO-CIENTÍFICO DE PERÍCIA',
  'MAER - MINISTÉRIO DA AERONÁUTICA',
  'MB - MARINHA DO BRASIL',
  'MD - MINISTÉRIO DA DEFESA',
  'MDS - MINISTÉRIO DA CIDADANIA',
  'MEC - MINISTÉRIO DA EDUCAÇÃO E CULTURA',
  'MEX - MINISTÉRIO DO EXÉRCITO',
  'MINDEF - MINISTÉRIO DA DEFESA',
  'MJ - MINISTÉRIO DA JUSTIÇA',
  'MM - MINISTÉRIO DA MARINHA',
  'MMA - MINISTÉRIO DA MARINHA',
  'MPAS - MINISTÉRIO DA PREVIDÊNCIA E ASSISTÊNCIA SOCIAL',
  'MPE - MINISTÉRIO PÚBLICO ESTADUAL',
  'MPF - MINISTÉRIO PÚBLICO FEDERAL',
  'MPT - MINISTÉRIO PÚBLICO DO TRABALHO',
  'MRE - MINISTÉRIO DAS RELAÇÕES EXTERIORES',
  'MT - MINISTÉRIO DO TRABALHO',
  'MTE - MINISTÉRIO DA ECONOMIA',
  'MTPS - MINISTÉRIO DO TRABALHO E PREVIDÊNCIA SOCIAL',
  'NUMIG - NÚCLEO DE POLÍCIA DE IMIGRAÇÃO',
  'OAB - ORDEM DOS ADVOGADOS DO BRASIL',
  'OMB - ORDENS DOS MÚSICOS DO BRASIL',
  'PC - POLÍCIA CIVIL',
  'PF - POLÍCIA FEDERAL',
  'PGFN - PROCURADORIA GERAL DA FAZENDA NACIONAL',
  'PM - POLÍCIA MILITAR',
  'POLITEC - PERÍCIA OFICIAL E IDENTIFICAÇÃO TÉCNICA',
  'PRF - POLÍCIA RODOVIÁRIA FEDERAL',
  'PTC - POLÍCIA TECNICO-CIENTÍFICA',
  'SCC - SECRETARIA DE ESTADO DA CASA CIVIL',
  'SCJDS - SECRETARIA COORDENADORA DE JUSTIÇA E DEFESA SOCIAL',
  'SDS - SECRETARIA DE DEFESA SOCIAL',
  'SECC - SECRETARIA DE ESTADO DA CASA CIVIL',
  'SECCDE - SECRETARIA DE ESTADO DA CASA CIVIL E DESENVOLVIMENTO ECONÔMICO',
  'SEDS - SECRETARIA DE ESTADO DA DEFESA SOCIAL',
  'SEGUP - SECRETARIA DE ESTADO DA SEGURANÇA PÚBLICA E DA DEFESA SOCIAL',
  'SEJSP - SECRETARIA DE ESTADO DE JUSTIÇA E SEGURANÇA PÚBLICA',
  'SEJUC - SECRETARIA DE ESTADO DA JUSTICA',
  'SEJUSP - SECRETARIA DE ESTADO DE JUSTIÇA E SEGURANÇA PÚBLICA',
  'SEPC - SECRETARIA DE ESTADO DA POLÍCIA CIVIL',
  'SES - SECRETARIA DE ESTADO DA SEGURANÇA',
  'SESC - SECRETARIA DE ESTADO DA SEGURANÇA E CIDADANIA',
  'SESDC - SECRETARIA DE ESTADO DA SEGURANÇA, DEFESA E CIDADANIA',
  'SESDEC - SECRETARIA DE ESTADO DA SEGURANÇA, DEFESA E CIDADANIA',
  'SESEG - SECRETARIA ESTADUAL DE SEGURANÇA',
  'SESP - SECRETARIA DE ESTADO DA SEGURANÇA PÚBLICA',
  'SESPAP - SECRETARIA DE ESTADO DA SEGURANÇA PÚBLICA E ADMINISTRAÇÃO PENITENCIÁRIA',
  'SESPDC - SECRETARIA DE ESTADO DE SEGURANÇA PUBLICA E DEFESA DO CIDADÃO',
  'SESPDS - SECRETARIA DE ESTADO DE SEGURANÇA PÚBLICA E DEFESA SOCIAL',
  'SGPC - SUPERINTENDÊNCIA GERAL DE POLÍCIA CIVIL',
  'SGPJ - SUPERINTENDÊNCIA GERAL DE POLÍCIA JUDICIÁRIA',
  'SIM - SERVIÇO DE IDENTIFICAÇÃO DA MARINHA',
  'SJ - SECRETARIA DA JUSTIÇA',
  'SJCDH - SECRETARIA DA JUSTIÇA E DOS DIREITOS HUMANOS',
  'SJDS - SECRETARIA COORDENADORA DE JUSTIÇA E DEFESA SOCIAL',
  'SJS - SECRETARIA DA JUSTIÇA E SEGURANÇA',
  'SJTC - SECRETARIA DA JUSTIÇA DO TRABALHO E CIDADANIA',
  'SJTS - SECRETARIA DA JUSTIÇA DO TRABALHO E SEGURANÇA',
  'SNJ - SECRETARIA NACIONAL DE JUSTIÇA / DEPARTAMENTO DE ESTRANGEIROS',
  'SPMAF - SERVIÇO DE POLÍCIA MARÍTIMA, AÉREA E DE FRONTEIRAS',
  'SPTC - SECRETARIA DE POLÍCIA TÉCNICO-CIENTÍFICA',
  'SRDPF - SUPERINTENDÊNCIA REGIONAL DO DEPARTAMENTO DE POLÍCIA FEDERAL',
  'SRF - RECEITA FEDERAL',
  'SRTE - SUPERINTENDÊNCIA REGIONAL DO TRABALHO',
  'SSDC - SECRETARIA DA SEGURANÇA, DEFESA E CIDADANIA',
  'SSDS - SECRETARIA DA SEGURANÇA E DA DEFESA SOCIAL',
  'SSI - SECRETARIA DE SEGURANÇA E INFORMAÇÕES',
  'SSP - SECRETARIA DE SEGURANÇA PÚBLICA',
  'SSPCGP - SECRETARIA DE SEGURANÇA PÚBLICA E COORDENADORIA GERAL DE PERÍCIAS',
  'SSPDC - SECRETARIA DE SEGURANÇA PÚBLICA E DEFESA DO CIDADÃO',
  'SSPDS - SECRETARIA DE SEGURANÇA PÚBLICA E DEFESA SOCIAL',
  'SSPPC - SECRETARIA DE SEGURANÇA PÚBLICA POLÍCIA CIVIL',
  'SUSEP - SUPERINTENDÊNCIA DE SEGUROS PRIVADOS',
  'SUSEPE - SUPERINTENDÊNCIA DOS SERVIÇOS PENITENCIÁRIOS',
  'TJ - TRIBUNAL DE JUSTIÇA',
  'TJAEM - TRIBUNAL ARBITRAL E MEDIAÇÃO DOS ESTADOS BRASILEIROS',
  'TRE - TRIBUNAL REGIONAL ELEITORAL',
  'TRF - TRIBUNAL REGIONAL FEDERAL',
  'TSE - TRIBUNAL SUPERIOR ELEITORAL',
  'XXX - ORGÃO ESTRANGEIRO',
  'ZZZ - OUTRO',
] as const;

export const CORREIOS_BUSCA_CEP_URL = 'https://buscacepinter.correios.com.br/app/endereco/index.php';

export interface FinancingReferenceItem {
  nome: string;
  telefone: string;
  tipo: string;
}

export interface Stage2FinancingData {
  // Dados Pessoais
  cpfCnpj: string;
  nome: string;
  dataNascimento: string; // YYYY-MM-DD
  sexo: string;
  estadoCivil: string;
  nacionalidade: string;
  naturalidade: string;
  alfabetizado: string;
  telefone: string;
  celular: string;
  email: string;
  nomeMae: string;
  nomePai: string;
  // Documento de Identificação (RG)
  rgNumero: string;
  rgOrgaoEmissor: string;
  rgDataEmissao: string; // YYYY-MM-DD
  rgEstado: string;
  // Benefício
  beneficioMatricula: string;
  // Endereço Residencial
  cep: string;
  logradouro: string;
  numero: string;
  bairro: string;
  complemento: string;
  cidade: string;
  estado: string;
  // Referências
  referencias: FinancingReferenceItem[];
  // Informações complementares (+ infos da Etapa 2 — opcionais na Etapa 1)
  profissao?: string;
  vinculo?: string;
  rendaMensal?: number | null;
  empresaNome?: string;
  tempoAtividade?: string;
  telefoneComercial?: string;
  bancoNome?: string;
  bancoAgencia?: string;
  bancoConta?: string;
  chavePix?: string;
  observacoesComplementares?: string;
}

export function createEmptyBorrowerForm(): Stage2FinancingData {
  return {
    cpfCnpj: '',
    nome: '',
    dataNascimento: '',
    sexo: '',
    estadoCivil: '',
    nacionalidade: '',
    naturalidade: '',
    alfabetizado: '',
    telefone: '',
    celular: '',
    email: '',
    nomeMae: '',
    nomePai: '',
    rgNumero: '',
    rgOrgaoEmissor: '',
    rgDataEmissao: '',
    rgEstado: '',
    beneficioMatricula: '',
    cep: '',
    logradouro: '',
    numero: '',
    bairro: '',
    complemento: '',
    cidade: '',
    estado: '',
    referencias: [{ nome: '', telefone: '', tipo: '' }],
  };
}

export function onlyDigits(value: string): string {
  return String(value || '').replace(/\D/g, '');
}

export function formatCpfCnpj(value: string): string {
  const digits = onlyDigits(value).slice(0, 14);
  if (digits.length <= 11) {
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
    if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  if (digits.length <= 12) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  }
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

export function isValidCpfCnpjLength(value: string): boolean {
  const len = onlyDigits(value).length;
  return len === 11 || len === 14;
}

export function maskCpfCnpj(value: unknown): string {
  const s = String(value || '').trim();
  const digits = onlyDigits(s);
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}.***.***-${digits.slice(9)}`;
  }
  if (digits.length === 14) {
    return `${digits.slice(0, 2)}.***.***/${digits.slice(8, 12)}-${digits.slice(12)}`;
  }
  return s;
}

export function formatPhoneBR(value: string): string {
  const digits = onlyDigits(value).slice(0, 11);
  if (digits.length <= 2) return digits.length ? `(${digits}` : '';
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

export function formatCep(value: string): string {
  const digits = onlyDigits(value).slice(0, 8);
  if (digits.length <= 5) return digits;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

export function normalizeDateInput(value: unknown): string {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  return '';
}

const SEXO_SET = new Set<string>(SEXO_OPTIONS);
const ESTADO_CIVIL_SET = new Set<string>(ESTADO_CIVIL_OPTIONS);
const NACIONALIDADE_SET = new Set<string>(NACIONALIDADE_OPTIONS);
const ALFABETIZADO_SET = new Set<string>(ALFABETIZADO_OPTIONS);
const UF_SET = new Set<string>(UF_OPTIONS);
const TIPO_REF_SET = new Set<string>(TIPO_REFERENCIA_OPTIONS);
const ORGAO_SET = new Set<string>(ORGAO_EMISSOR_OPTIONS);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateStage1BasicPayload(
  raw: unknown
): { ok: true; data: Stage1BasicData } | { ok: false; errors: string[] } {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const errors: string[] = [];
  const str = (key: string) => String(input[key] ?? '').trim();

  const creditModality = normalizeCreditModality(input.creditModality ?? input.credit_modality);
  if (!creditModality) {
    errors.push('Selecione a modalidade de crédito (CLT/Consignado/FGTS/INSS ou Crédito Pessoal na Conta de Luz).');
  }

  const cpfCnpjRaw = str('cpfCnpj') || str('cpf');
  const cpfCnpj = formatCpfCnpj(cpfCnpjRaw);
  if (!isValidCpfCnpjLength(cpfCnpj)) {
    errors.push('CPF é obrigatório e deve ter 11 dígitos (ou CNPJ com 14 dígitos).');
  }

  const nome = str('nome');
  if (nome.length < 3) {
    errors.push('Nome completo é obrigatório.');
  }

  const dataNascimento = normalizeDateInput(input.dataNascimento ?? input.data_nascimento);
  if (!ISO_DATE_RE.test(dataNascimento)) {
    errors.push('Data de aniversário (nascimento) é obrigatória.');
  }

  const celular = formatPhoneBR(str('celular') || str('telefone'));
  if (onlyDigits(celular).length < 10) {
    errors.push('Telefone para contato com DDD é obrigatório.');
  }

  const email = str('email').toLowerCase();
  if (!EMAIL_RE.test(email)) {
    errors.push('E-mail para contato válido é obrigatório.');
  }

  // Endereço Residencial
  const cep = formatCep(str('cep'));
  if (onlyDigits(cep).length !== 8) {
    errors.push('CEP é obrigatório e deve ter 8 dígitos.');
  }

  const logradouro = str('logradouro');
  if (logradouro.length < 2) {
    errors.push('Logradouro (rua/avenida) é obrigatório.');
  }

  const numero = str('numero');
  if (!numero) {
    errors.push('Número do endereço é obrigatório.');
  }

  const bairro = str('bairro');
  if (bairro.length < 2) {
    errors.push('Bairro é obrigatório.');
  }

  const complemento = str('complemento');

  const cidade = str('cidade');
  if (cidade.length < 2) {
    errors.push('Cidade é obrigatória.');
  }

  const estado = str('estado').toUpperCase();
  if (!UF_SET.has(estado)) {
    errors.push('Estado (UF) do endereço é obrigatório.');
  }

  if (errors.length > 0 || !creditModality) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      creditModality,
      cpfCnpj,
      nome,
      dataNascimento,
      celular,
      email,
      cep,
      logradouro,
      numero,
      bairro,
      complemento,
      cidade,
      estado,
    },
  };
}

export function validateStage2FinancingPayload(
  raw: unknown
): { ok: true; data: Stage2FinancingData } | { ok: false; errors: string[] } {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const errors: string[] = [];

  const str = (key: string) => String(input[key] ?? '').trim();

  const cpfCnpjRaw = str('cpfCnpj');
  const cpfCnpj = formatCpfCnpj(cpfCnpjRaw);
  if (!isValidCpfCnpjLength(cpfCnpj)) {
    errors.push('CPF/CNPJ é obrigatório e deve ter 11 (CPF) ou 14 (CNPJ) dígitos.');
  }

  const nome = str('nome');
  if (nome.length < 3) errors.push('Nome completo é obrigatório.');

  const dataNascimento = normalizeDateInput(input.dataNascimento);
  if (!ISO_DATE_RE.test(dataNascimento)) {
    errors.push('Data de Nascimento é obrigatória.');
  }

  const sexo = str('sexo').toUpperCase();
  if (!SEXO_SET.has(sexo)) errors.push('Sexo é obrigatório.');

  const estadoCivil = str('estadoCivil').toUpperCase();
  if (estadoCivil && !ESTADO_CIVIL_SET.has(estadoCivil)) {
    errors.push('Estado Civil inválido.');
  }

  const nacionalidade = str('nacionalidade').toUpperCase();
  if (!NACIONALIDADE_SET.has(nacionalidade)) errors.push('Nacionalidade é obrigatória.');

  const naturalidade = str('naturalidade');
  if (naturalidade.length < 2) errors.push('Naturalidade é obrigatória.');

  const alfabetizado = str('alfabetizado').toUpperCase();
  if (!ALFABETIZADO_SET.has(alfabetizado)) errors.push('Campo Alfabetizado é obrigatório.');

  const telefoneRaw = str('telefone');
  const telefone = telefoneRaw ? formatPhoneBR(telefoneRaw) : '';

  const celular = formatPhoneBR(str('celular'));
  if (onlyDigits(celular).length < 10) {
    errors.push('Celular é obrigatório e deve conter DDD + número.');
  }

  const email = str('email').toLowerCase();
  if (!EMAIL_RE.test(email)) errors.push('E-mail válido é obrigatório.');

  const nomeMae = str('nomeMae');
  if (nomeMae.length < 3) errors.push('Nome da Mãe é obrigatório.');

  const nomePai = str('nomePai');

  // Documento de Identificação (RG)
  const rgNumero = str('rgNumero');
  if (rgNumero.length < 2) errors.push('Nº do RG é obrigatório.');

  const rgOrgaoEmissor = str('rgOrgaoEmissor');
  if (!rgOrgaoEmissor || !ORGAO_SET.has(rgOrgaoEmissor)) {
    errors.push('Órgão Emissor do RG é obrigatório.');
  }

  const rgDataEmissao = normalizeDateInput(input.rgDataEmissao);
  if (!ISO_DATE_RE.test(rgDataEmissao)) {
    errors.push('Data de Emissão do RG é obrigatória.');
  }

  const rgEstado = str('rgEstado').toUpperCase();
  if (!UF_SET.has(rgEstado)) errors.push('Estado (UF) de emissão do RG é obrigatório.');

  // Benefício
  const beneficioMatricula = str('beneficioMatricula');
  if (!beneficioMatricula) errors.push('Nº da Matrícula (Benefício) é obrigatório.');

  // Endereço Residencial
  const cep = formatCep(str('cep'));
  if (onlyDigits(cep).length !== 8) errors.push('CEP é obrigatório e deve ter 8 dígitos.');

  const logradouro = str('logradouro');
  if (logradouro.length < 2) errors.push('Logradouro é obrigatório.');

  const numero = str('numero');
  if (!numero) errors.push('Número do endereço é obrigatório.');

  const bairro = str('bairro');
  if (bairro.length < 2) errors.push('Bairro é obrigatório.');

  const complemento = str('complemento');

  const cidade = str('cidade');
  if (cidade.length < 2) errors.push('Cidade é obrigatória.');

  const estado = str('estado').toUpperCase();
  if (!UF_SET.has(estado)) errors.push('Estado (UF) do endereço é obrigatório.');

  // Referências (mínimo 1 obrigatória)
  const rawRefs = Array.isArray(input.referencias) ? input.referencias : [];
  const referencias: FinancingReferenceItem[] = [];

  if (rawRefs.length === 0) {
    errors.push('Informe ao menos 1 referência pessoal ou comercial.');
  } else {
    rawRefs.forEach((item, idx) => {
      const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const refNome = String(r.nome ?? '').trim();
      const refTel = formatPhoneBR(String(r.telefone ?? ''));
      const refTipo = String(r.tipo ?? '').trim().toUpperCase();

      if (refNome.length < 2) {
        errors.push(`Referência #${idx + 1}: Nome é obrigatório.`);
      }
      if (onlyDigits(refTel).length < 10) {
        errors.push(`Referência #${idx + 1}: Telefone válido com DDD é obrigatório.`);
      }
      if (!TIPO_REF_SET.has(refTipo)) {
        errors.push(`Referência #${idx + 1}: Tipo de Referência é obrigatório.`);
      }
      referencias.push({ nome: refNome, telefone: refTel, tipo: refTipo });
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  // Campos complementares da Etapa 2 (+ infos)
  const profissao = str('profissao');
  const vinculo = str('vinculo').toUpperCase();
  const rendaRaw = input.rendaMensal;
  let rendaMensal: number | null = null;
  if (rendaRaw !== undefined && rendaRaw !== null && String(rendaRaw).trim() !== '') {
    const cleaned = String(rendaRaw).replace(/[R$\s.]/g, '').replace(',', '.');
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed) && parsed > 0) {
      rendaMensal = Math.round(parsed * 100) / 100;
    }
  }
  const empresaNome = str('empresaNome');
  const tempoAtividade = str('tempoAtividade');
  const telefoneComercialRaw = str('telefoneComercial');
  const telefoneComercial = telefoneComercialRaw ? formatPhoneBR(telefoneComercialRaw) : '';
  const bancoNome = str('bancoNome');
  const bancoAgencia = str('bancoAgencia');
  const bancoConta = str('bancoConta');
  const chavePix = str('chavePix');
  const observacoesComplementares = str('observacoesComplementares');

  return {
    ok: true,
    data: {
      cpfCnpj,
      nome,
      dataNascimento,
      sexo,
      estadoCivil,
      nacionalidade,
      naturalidade,
      alfabetizado,
      telefone,
      celular,
      email,
      nomeMae,
      nomePai,
      rgNumero,
      rgOrgaoEmissor,
      rgDataEmissao,
      rgEstado,
      beneficioMatricula,
      cep,
      logradouro,
      numero,
      bairro,
      complemento,
      cidade,
      estado,
      referencias,
      ...(profissao ? { profissao } : {}),
      ...(vinculo ? { vinculo } : {}),
      ...(rendaMensal !== null ? { rendaMensal } : {}),
      ...(empresaNome ? { empresaNome } : {}),
      ...(tempoAtividade ? { tempoAtividade } : {}),
      ...(telefoneComercial ? { telefoneComercial } : {}),
      ...(bancoNome ? { bancoNome } : {}),
      ...(bancoAgencia ? { bancoAgencia } : {}),
      ...(bancoConta ? { bancoConta } : {}),
      ...(chavePix ? { chavePix } : {}),
      ...(observacoesComplementares ? { observacoesComplementares } : {}),
    },
  };
}

export function validateStage2ComplementaryPayload(
  raw: unknown,
  opts: { requireExtraInfo?: boolean } = {}
): { ok: true; data: Stage2FinancingData } | { ok: false; errors: string[] } {
  const base = validateStage2FinancingPayload(raw);
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const extraErrors: string[] = [];

  if (opts.requireExtraInfo) {
    const profissao = String(input.profissao ?? '').trim();
    const vinculo = String(input.vinculo ?? '').trim();
    const rendaRaw = String(input.rendaMensal ?? '').trim();
    const cleaned = rendaRaw.replace(/[R$\s.]/g, '').replace(',', '.');
    const parsed = Number(cleaned);

    if (profissao.length < 2) {
      extraErrors.push('Profissão / Ocupação é obrigatória na Etapa 2.');
    }
    if (!vinculo) {
      extraErrors.push('Vínculo profissional é obrigatório na Etapa 2.');
    }
    if (!rendaRaw || !Number.isFinite(parsed) || parsed <= 0) {
      extraErrors.push('Renda Mensal (R$) válida é obrigatória na Etapa 2.');
    }
  }

  if (!base.ok) {
    return { ok: false, errors: [...base.errors, ...extraErrors] };
  }
  if (extraErrors.length > 0) {
    return { ok: false, errors: extraErrors };
  }
  return base;
}

export function getStageBadgeInfo(creditStage?: number | null, stage2Status?: string | null): {
  label: string;
  shortLabel: string;
  color: string;
  bg: string;
  border: string;
} {
  const stage = Number(creditStage || 1);
  const st2 = String(stage2Status || 'NOT_REQUESTED').toUpperCase();

  if (st2 === 'PENDING') {
    return {
      label: 'Etapa 2 liberada — preencher ficha e documentos',
      shortLabel: 'Etapa 2 pendente',
      color: '#b45309',
      bg: '#fffbeb',
      border: '#fcd34d',
    };
  }
  if (st2 === 'SUBMITTED') {
    return {
      label: 'Etapa 2 enviada — em análise',
      shortLabel: 'Etapa 2 enviada',
      color: '#4338ca',
      bg: '#eef2ff',
      border: '#c7d2fe',
    };
  }
  if (st2 === 'APPROVED') {
    return {
      label: 'Etapa 2 aprovada',
      shortLabel: 'Etapa 2 aprovada',
      color: '#047857',
      bg: '#ecfdf5',
      border: '#a7f3d0',
    };
  }
  return {
    label: stage >= 2 ? 'Etapa 2' : 'Etapa 1 — Cadastro inicial',
    shortLabel: 'Etapa 1',
    color: '#475569',
    bg: '#f1f5f9',
    border: '#cbd5e1',
  };
}

// ── Termos e versão de autorização do paciente (LGPD + contato se crédito) ───
export const FINANCING_CONSENT_VERSION = 'v2.0';

export function getConsentVersionSummary(version?: string | null): string {
  const v = String(version || '').trim();
  if (!v) return 'Registrado';
  if (v === 'v2.0') return 'v2.0 — Consulta de dados + contato Benavera se houver crédito';
  if (v === 'v1.0') return 'v1.0 — Análise de crédito (LGPD)';
  return v;
}
