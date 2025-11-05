const { MongoClient, ObjectId } = require('mongodb');
require('dotenv').config();

const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME || 'ventas';

if (!uri) {
  console.error('ERROR: Define MONGODB_URI en el archivo .env');
  process.exit(1);
}

/**
 * Intenta convertir un id a ObjectId si es posible, si no devuelve el valor original.
 */
function tryObjectId(id) {
  if (!id) return id;
  try {
    return new ObjectId(id);
  } catch (e) {
    return id; // puede ser un string no ObjectId
  }
}

/**
 * Comprar boleto de forma atómica.
 * @param {string} cliente_id
 * @param {string} evento_id
 * @returns {Promise<boolean>} true si compra exitosa, false si no hay capacidad
 */
async function comprar_boleto(cliente_id, evento_id) {
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbName);
  const eventos = db.collection('eventos');
  const boletos = db.collection('boletos');

  const session = client.startSession();

  const transactionOptions = {
    readPreference: 'primary',
    readConcern: { level: 'local' },
    writeConcern: { w: 'majority' }
  };

  const eventoId = tryObjectId(evento_id);

  try {
    const txnResult = await session.withTransaction(async () => {
      // Intentamos decrementar la capacidad condicionalmente
      const updateRes = await eventos.updateOne(
        { _id: eventoId, capacidad_restante: { $gt: 0 } },
        { $inc: { capacidad_restante: -1 } },
        { session }
      );

      // Si no se actualizó, no hay capacidad -> abortar
      if (updateRes.modifiedCount === 0) {
        // Lanzamos error específico para diferenciar el motivo
        throw new Error('NO_CAPACITY');
      }

      // Insertar boleto asociado al cliente
      const boletoDoc = {
        evento_id: eventoId,
        cliente_id: cliente_id,
        creado_en: new Date()
      };

      await boletos.insertOne(boletoDoc, { session });

      // Si llegamos aquí, la transacción será confirmada por withTransaction
      return true;
    }, transactionOptions);

    // Si la transacción finalizó correctamente, withTransaction devuelve lo que devolvió el callback
    return txnResult === true;
  } catch (err) {
    if (err && err.message === 'NO_CAPACITY') {
      // Capacidad insuficiente -> devolvemos false (la transacción ya fue abortada)
      return false;
    }
    // Otros errores -> relanzamos o los mostramos
    console.error('Error en comprar_boleto:', err);
    throw err;
  } finally {
    await session.endSession();
    await client.close();
  }
}

/**
 * Ejemplo de uso:
 * (Descomenta y ajusta los ids para probar)
 */
if (require.main === module) {
  (async () => {
    try {
      // Reemplaza por un cliente y evento válidos en tu BD
      const cliente = 'cliente_ejemplo_123';
      const evento = '64a1b2c3d4e5f67890123456'; // ejemplo de ObjectId hex (24 chars)

      const ok = await comprar_boleto(cliente, evento);
      if (ok) {
        console.log('Compra exitosa ✅');
      } else {
        console.log('No hay capacidad para este evento ❌');
      }
    } catch (e) {
      console.error('Fallo al intentar comprar:', e);
    }
  })();
}

module.exports = { comprar_boleto };