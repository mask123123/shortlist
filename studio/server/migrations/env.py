from alembic import context

from storage import Base, database_engine, database_url


def run():
    provided = context.config.attributes.get("connection")
    if provided is not None:
        context.configure(
            connection=provided,
            target_metadata=Base.metadata,
            render_as_batch=provided.dialect.name == "sqlite",
        )
        with context.begin_transaction():
            context.run_migrations()
        return
    url = database_url()
    if context.is_offline_mode():
        context.configure(url=url, literal_binds=True, target_metadata=Base.metadata)
        with context.begin_transaction():
            context.run_migrations()
        return
    engine = database_engine(url)
    with engine.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=Base.metadata,
            render_as_batch=engine.dialect.name == "sqlite",
        )
        with context.begin_transaction():
            context.run_migrations()
    engine.dispose()


run()
