from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL


class Settings(BaseSettings):
    service_name: str = "crypto-radar-api"
    mysql_host: str = Field(default="YOUR_SERVER_IP", validation_alias="MYSQL_HOST")
    mysql_port: int = Field(default=3306, validation_alias="MYSQL_PORT")
    mysql_database: str = Field(default="crypto_radar", validation_alias="MYSQL_DATABASE")
    mysql_user: str = Field(default="crypto_radar_app", validation_alias="MYSQL_USER")
    mysql_password: str = Field(default="", validation_alias="MYSQL_PASSWORD")
    mysql_migration_user: str = Field(
        default="crypto_radar_migrator", validation_alias="MYSQL_MIGRATION_USER"
    )
    mysql_migration_password: str = Field(
        default="", validation_alias="MYSQL_MIGRATION_PASSWORD"
    )
    ai_provider: str = Field(default="disabled", validation_alias="AI_PROVIDER")
    ai_model: str = Field(default="local-rules", validation_alias="AI_MODEL")
    ai_timeout_seconds: int = Field(default=30, validation_alias="AI_TIMEOUT_SECONDS")
    ai_max_input_chars: int = Field(default=12000, validation_alias="AI_MAX_INPUT_CHARS")
    discovery_auto_enabled: bool = Field(default=False, validation_alias="DISCOVERY_AUTO_ENABLED")
    discovery_interval_seconds: int = Field(default=7200, validation_alias="DISCOVERY_INTERVAL_SECONDS")
    discovery_initial_delay_seconds: int = Field(default=10, validation_alias="DISCOVERY_INITIAL_DELAY_SECONDS")
    discovery_ingest_token: str = Field(default="", validation_alias="DISCOVERY_INGEST_TOKEN")

    model_config = SettingsConfigDict(env_prefix="", extra="ignore")

    @property
    def runtime_database_url(self) -> str:
        return self._database_url(
            username=self.mysql_user,
            password=self.mysql_password,
            username_env="MYSQL_USER",
            password_env="MYSQL_PASSWORD",
        )

    @property
    def migration_database_url(self) -> str:
        return self._database_url(
            username=self.mysql_migration_user,
            password=self.mysql_migration_password,
            username_env="MYSQL_MIGRATION_USER",
            password_env="MYSQL_MIGRATION_PASSWORD",
        )

    def _database_url(
        self, *, username: str, password: str, username_env: str, password_env: str
    ) -> str:
        cleaned_username = username.strip()
        if not cleaned_username:
            raise ValueError(f"{username_env} must not be empty")
        if cleaned_username.lower() == "root":
            raise ValueError(f"{username_env} must not be root")
        if not password:
            raise ValueError(f"{password_env} must not be empty")

        url = URL.create(
            drivername="mysql+pymysql",
            username=cleaned_username,
            password=password,
            host=self.mysql_host,
            port=self.mysql_port,
            database=self.mysql_database,
        )
        return url.render_as_string(hide_password=False)


settings = Settings()
