# ✦ Darkwave Studio — Deltarune Song Creator

Um **estúdio musical online gratuito para criar trilhas originais de RPG**, com estética de RPG retrô inspirada na atmosfera de *DELTARUNE*. Funciona inteiramente no navegador; não exige conta, servidor ou instalação.

> Projeto independente de fãs. Não é afiliado a Toby Fox, DELTARUNE ou seus distribuidores. As músicas de exemplo foram compostas para este projeto, sem uso de gravações, sprites ou faixas oficiais.

## Eco do Mestre — sessões narrativas

Abra [`eco.html`](./eco.html) ou use o botão **Eco do Mestre** no menu. Com o Supabase configurado, sessões e mídias ficam em armazenamento privado na nuvem, os jogadores abrem as memórias pelo código em qualquer dispositivo, e a biblioteca pessoal pode ser sincronizada por conta. Edições mantêm versões anteriores; sessões excluídas vão para a lixeira, sem apagar os arquivos. O IndexedDB antigo continua sendo mantido para migração e cópia local.

### Ativar armazenamento na nuvem

1. Crie um projeto Supabase e execute [`supabase/schema.sql`](./supabase/schema.sql) no SQL Editor.
2. Crie o usuário do Mestre em **Authentication → Users**. No SQL Editor, autorize-o substituindo o e-mail:
   ```sql
   insert into public.eco_admins (user_id)
   select id from auth.users where email = 'mestre@exemplo.com'
   on conflict (user_id) do nothing;
   ```
   O portal do Mestre entra pelo PIN local `1324`. Esse PIN não concede acesso às sessões na nuvem: operações compartilhadas continuam sujeitas à autorização do Supabase.
3. Instale o Supabase CLI, vincule o projeto (`supabase link --project-ref SEU_PROJECT_REF`) e publique a função de acesso por código: `supabase functions deploy eco-unlock`. Ela cria links temporários para mídias privadas sem expor a chave administrativa no site.
4. Em **Project Settings → API**, copie a Project URL e a chave **anon/publishable** para `url` e `anonKey` em `eco-config.js`. A chave pública é destinada ao navegador; **nunca** coloque a `service_role` key nesse arquivo.
5. Configure as URLs permitidas em **Authentication → URL Configuration**: a URL do GitHub Pages e o endereço do preview do Codespaces usado para migrar os dados. Confirme também as regras de confirmação de e-mail.
6. Publique `eco-config.js` com os outros arquivos. Com `url`/`anonKey` vazios, os dados antigos ficam disponíveis somente para consulta: novos salvamentos são bloqueados até conectar a nuvem.

O bucket aceita até 250 MiB por arquivo, mas o limite máximo do plano Supabase também precisa permitir o tamanho desejado. A migração no painel do Mestre envia as cópias do IndexedDB do **endereço atualmente aberto** para a nuvem e não apaga os originais. Para migrar vídeos do Codespaces, abra o Eco pelo preview original, entre com a conta do Mestre e use **Importar dados deste navegador**. Jogadores podem criar conta em **Minha biblioteca** para sincronizar favoritos, pastas e conexões entre dispositivos; sem conta, a biblioteca continua local.

O armazenamento em nuvem evita a perda causada por trocar a origem/site ou dispositivo, mas não é garantia contra falhas ou encerramento da conta do provedor. Mantenha uma cópia externa das mídias importantes e não compartilhe credenciais. A biblioteca local antiga de cada jogador só pode ser copiada ao entrar na conta pelo mesmo endereço onde ela foi salva.

## Estúdio V5 — edição avançada, arranjos e MIDI

A versão atual introduz ferramentas inspiradas no fluxo de trabalho dos editores MIDI clássicos (em especial o piano roll e as teclas de atalho do LMMS) e no uso de motivos recorrentes em RPGs. Todas as sugestões musicais geradas pelo aplicativo são originais.

**Novidades:**
- **Desenhar, Mover e Apagar:** selecione notas, mova na grade ou arraste sua borda direita para redimensionar. Clique direito apaga, e o modo selecionado é destacado.
- **Escala e tonalidade:** escolha nota fundamental (12 opções), maior, menor, pentatônica ou cromática. A grade sinaliza notas fora da escala, e o bloqueio opcional ajusta o desenho à nota permitida mais próxima.
- **Intensidade:** seleção de nota com controle de velocity; **mixer de volume por faixa** aplicado na reprodução e na exportação WAV, ambos preservados no projeto.
- **Edição prática:** desfazer, refazer, copiar e colar nota, transposição de oitava, quantização da faixa e duplicar compasso.
- **Metrônomo** opcional, **loop** com início/fim configuráveis e clique na régua para escolher a reprodução.
- **Assistente de composição:** progressões próprias de acordes, baixos, arpejos e variações de um motivo criado pelo usuário. As sugestões são adicionadas ao projeto, não substituem suas melodias.
- **MIDI 1.0:** importe arquivos com eventos comuns de notas, tempo e faixas e exporte seus projetos para um arquivo .mid reproduzível em outros editores. Sons próprios do site não são incorporados ao MIDI; instrumentos General MIDI são apenas aproximações. Formatos SMPTE incomuns não são suportados. Importação fica limitada a oito faixas e até 32 compassos.
- **Guia de composição dentro do site:** dicas de motivos, camadas, contraste e edição, com links para referências didáticas.

**Cuidados:** o piano roll trabalha entre MIDI 45 e 72, e notas importadas fora dessa faixa são deslocadas em oitavas. A análise de gravações musicais completas continua experimental e não oferece separação neural de instrumentos. O site é estático e roda localmente no navegador; confira os recursos de microfone no navegador que você utiliza.

**Referências consultadas:** [Wiki de motivos da trilha de Deltarune](https://deltarune.wiki/w/Leitmotifs), [Vídeos introdutórios de composição e piano roll no LMMS](https://docs.lmms.io/user-manual/resources/videos), [Mapa de atalhos de piano roll do LMMS](https://docs.lmms.io/user-manual/resources/key-mappings) e [boas práticas de Web Audio da MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices).

## ✨ O que está pronto

### Conversor V3 e nova biblioteca de timbres (outubro de 2026)

- **Correção principal:** a importação "Desmontar e colocar no estúdio" usa agora o `analysis-v3.js`, que analisa mudanças de nota ao longo do tempo e sinais de início de cada som (onsets). Isso substitui o método anterior, que podia inventar acordes e notas extras.
- **Escolha a modalidade certa:** o botão **▶ RETRÔ FIEL** reproduz a gravação original com bit depth / taxa efetiva reduzidos, mantendo as notas e a interpretação do áudio. O botão **▶ ORIGINAL** ajuda a comparar. Para baixar esta versão, use **CONVERTER E BAIXAR WAV**.
- **Notas editáveis são uma aproximação:** o botão **DESMONTAR E COLOCAR NO ESTÚDIO** gera notas quantizadas para oito faixas, escolhendo sugestões de instrumentos retro/chiptune. **Não** é uma separação neural de fontes, nem recupera stems individuais. Em músicas com muitos instrumentos, vocais misturados ou efeitos, a reconstrução pode diferir bastante da gravação.
- **26 opções de timbres selecionáveis por faixa:** pulse 8-bit, triângulo NES, arpejo, piano elétrico, órgão, celesta, sinos, marimba, carrilhão, harpa, baixos, cordas, coro, metais, flauta, bateria e outros. Escolha a faixa, mude **TIMBRE** no editor e aperte **OUVIR SOM**.
- **Proteção de projetos:** os timbres salvos anteriormente continuam compatíveis; o novo campo `instrument` é opcional em arquivos JSON antigos.
- **Comparação realista:** use **DETALHAMENTO**, **ANDAMENTO** e experimente trocar os instrumentos das faixas até chegar à estética desejada. O processamento musical do arranjador considera os primeiros 75 segundos do áudio importado; a grade tem limite de 32 compassos.

#### Diferença entre os dois resultados

| Ferramenta | Preserva a música original? | Permite editar notas individuais? |
|---|---|---|
| **Retrofiel** (bitcrush) | Sim, preserva a interpretação e a estrutura, alterando o timbre | Não |
| **Desmontar no estúdio** (análise espectral) | Parcialmente; extração aproximada | Sim |

Para separação mais precisa de vozes e instrumentos reais, seria necessário integrar um modelo neural de *source separation*. Isso **ainda não está integrado** a este site estático.

### Atualização: estúdio, voz e arranjador automático

- **Prévia de instrumento:** clique em **▶** em cada faixa ou em **▶ OUVIR SOM** no editor para ouvir o timbre antes de adicionar notas. Também existe **PRÉVIA AO PASSAR**, que toca a nota sob o mouse sem escrevê-la.
- **Gravador de voz:** nova aba **Cantarolar** para gravar pelo microfone (até 45 segundos), reproduzir o áudio e convertê-lo em notas ou batidas. Você escolhe modo automático, melodia, baixo ou ritmo, quantização e detecção automática de BPM ou BPM do estúdio.
- **Transcrição de voz:** analisa periodicidade para identificar tom, suaviza saltos de oitava e arredonda notas/tempos à grade. Escolhe sintetizador retrô aproximado usando registro, brilho e articulação. Não copia exatamente a voz nem garante notas perfeitas.
- **Importação musical para faixas:** na aba **Conversor**, o botão **DESMONTAR E COLOCAR NO ESTÚDIO** usa estimativas espectrais para distribuir melodia, graves, harmonia e transientes nas faixas do estúdio. É uma **separação aproximada**, não uma extração de instrumentos originais: músicas complexas podem exigir edição.
- **Projetos maiores:** agora você pode selecionar 4, 8, 16 ou 32 compassos; o arranjador amplia automaticamente a grade conforme necessário, até esse limite.
- **Operação local e privada:** o áudio do microfone ou do arquivo é processado no próprio navegador. O microfone exige HTTPS (já fornecido pelo GitHub Pages) e autorização de acesso.
- **Performance:** a transcrição analisa gravações de até 65 segundos (gravação pelo site: 45 s); o importador analisa os primeiros 75 segundos de música, respeitando o limite de 32 compassos. Resultados melhores com áudio limpo, mix pouco densa e notas bem definidas.



- **Piano roll** de 64 a 512 passos (4–32 compassos em 4/4) com 28 alturas de notas, duração de notas ajustável, desenho por arraste e exclusão por clique ou botão direito.
- **8 pistas**: Lead dos Sonhos, Teclas Encantadas, Sinos de Cristal, Baixo Profundo, Névoa Estelar, Arpejo Mágico, Kick e Hat, todas sintetizadas no navegador via Web Audio API.
- Controle de **BPM (50–240)**, swing, volume, mute, solo, play/pause, stop e desfazer.
- **Três composições demonstrativas originais** (Batalha, Sonho e Mistério) e projeto vazio.
- **Exportação de WAV** estéreo usando OfflineAudioContext, pronta para editar ou usar em RPG.
- **Salvar múltiplos projetos no navegador** (localStorage), abrir, excluir, exportar e importar **JSON** para compartilhar com amigos.
- **Conversor experimental de áudio**: importa WAV/MP3/OGG compatível e cria versão com bit depth e taxa de amostragem efetiva reduzidos; permite ouvir e baixar WAV.
- **Extrator básico de melodia (beta)**: tenta detectar uma linha monofônica e inseri-la no editor. Melhor com áudio de um instrumento solo. Não faz separação de stems nem converte automaticamente uma música inteira em uma composição nova de DELTARUNE.
- Layout responsivo, teclado acessível e ajuda integrada.

## 🌐 Publicar com GitHub Pages

1. Abra a página **Settings → Pages** deste repositório.
2. Em **Build and deployment**, selecione **Deploy from a branch**.
3. Escolha **main** e **/(root)**; clique em **Save**.
4. Quando o GitHub Pages publicar, o endereço aparecerá nessa mesma tela.

Não é necessário Node, build ou workflow: o site é feito com arquivos estáticos na raiz.

## 🎼 Como usar

1. Abra o **Estúdio** e selecione uma faixa.
2. Clique nas células da grade para desenhar notas. Segure o botão e arraste para escrever várias.
3. Selecione a duração da nota, altere BPM e pressione **Play**.
4. Use **Exportar WAV** para gerar o áudio.
5. Use **Salvar no estúdio** para manter vários projetos neste navegador e **Baixar projeto** para ter uma cópia permanente.

**Atalhos:** Espaço = play/pause; Ctrl+S = salvar uma versão na biblioteca; Ctrl+Z = desfazer; teclas 1–8 = selecionar faixas.

## 🔧 Arquivos

- \`index.html\` — estrutura da interface
- \`style.css\` — visual responsivo
- \`app.js\` — sequenciador, síntese, projetos e conversor
- \`audio-lab.js\` — gravação local, detecção de notas/batidas e importador espectral aproximado

### Imagem de fundo personalizada

A arte de fundo definitiva poderá ser incorporada quando for fornecida. A atual usa gradientes, estrelas e elementos abstratos feitos com CSS — sem imagens de terceiros.

## Privacidade e limitações

Todas as músicas e os arquivos importados são processados no **próprio navegador**; o site não envia áudio a servidores. Os salvamentos locais podem desaparecer caso o navegador limpe os dados do site: **exporte o JSON** para fazer backup. WAVs exportados pelo sequenciador duram os compassos definidos no projeto (4, 8, 16 ou 32). O processamento retrô de áudio limita o resultado aos primeiros 180 segundos do arquivo. O site funciona melhor nas versões recentes do Chrome, Edge e Firefox.

Nenhum áudio ou arte oficial de DELTARUNE é distribuído neste repositório.


## 🖼️ GIF animado do projeto

O arquivo \`assets/deltarune-background.gif\` foi enviado pelo proprietário do projeto e está hospedado **no próprio repositório**, sem depender de links externos. A animação aparece ao fundo da página e também como destaque à direita do cabeçalho.

O CSS mantém a arte em proporção, aplica camadas escuras para legibilidade e ajusta o enquadramento para celular. O navegador respeita \`prefers-reduced-motion\`, evitando a animação quando o usuário pede movimento reduzido. A paleta da interface acompanha os tons de azul elétrico, ciano e preto da imagem.
